package org.koitharu.kotatsu.explore.ui.catalogue

import android.content.Context
import android.net.ConnectivityManager
import android.view.LayoutInflater
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.ui.PlayerView
import coil3.ImageLoader
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import coil3.request.crossfade
import coil3.size.Size
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import org.koitharu.kotatsu.R
import org.koitharu.kotatsu.anime.AnimeEpisodeMeta
import org.koitharu.kotatsu.anime.player.AnimePlaybackSession
import org.koitharu.kotatsu.core.prefs.AppSettings
import org.koitharu.kotatsu.core.util.ext.mangaSourceExtra
import org.koitharu.kotatsu.home.ui.model.HomeMode
import kotlin.math.abs

class CatalogueActions(
	val onVisible: (Int) -> Unit,
	/** Anime / TV: straight into the portrait watch page on this episode. */
	val onPlayEpisode: (CatalogueCard) -> Unit,
	val onOpenDetails: (CatalogueCard) -> Unit,
	/** Manga / webtoon / novel: open the reader on the title. */
	val onRead: (CatalogueCard) -> Unit,
	val onListen: (CatalogueCard) -> Unit,
	/** Pull down on the feed: load it again from the top. */
	val onRefresh: () -> Unit,
)

private fun isAutoplayAllowed(context: Context, mode: String): Boolean = when (mode) {
	AppSettings.CATALOGUE_AUTOPLAY_OFF -> false
	AppSettings.CATALOGUE_AUTOPLAY_ALWAYS -> true
	else -> {
		val cm = context.getSystemService(ConnectivityManager::class.java)
		cm != null && !cm.isActiveNetworkMetered
	}
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CatalogueScreen(
	state: CatalogueState,
	imageLoader: ImageLoader,
	autoplay: String,
	active: Boolean,
	resolvePreview: suspend (CatalogueCard) -> List<PreviewCandidate>,
	actions: CatalogueActions,
	modifier: Modifier = Modifier,
) {
	// Nothing here sits on a Surface, so text would default to black on the dark feed (titles and the novel text
	// were invisible); give it the theme's own on-surface colour.
	CompositionLocalProvider(LocalContentColor provides MaterialTheme.colorScheme.onSurface) {
	// Pull down anywhere on the feed to load it again, the way Discover and Sources do
	var refreshing by remember { mutableStateOf(false) }
	val loadingNow by rememberUpdatedState(state.isLoading)
	LaunchedEffect(refreshing) {
		if (refreshing) {
			// Give the reload a moment to start, then hold the spinner until it has finished
			delay(500)
			snapshotFlow { loadingNow }.first { !it }
			refreshing = false
		}
	}
	PullToRefreshBox(
		isRefreshing = refreshing,
		onRefresh = {
			refreshing = true
			actions.onRefresh()
		},
		modifier = modifier.fillMaxSize(),
	) {
		when {
			state.noSources -> Message("No extensions installed for this mode yet.\nAdd some from the extension settings.")
			state.isLoading && state.cards.isEmpty() -> CircularProgressIndicator(Modifier.align(Alignment.Center))
			state.failed && state.cards.isEmpty() -> Message("Nothing loaded. Pull down to try again, or check your connection.")
			state.mode == HomeMode.ANIME ->
				EpisodeFeed(state, imageLoader, autoplay, active, resolvePreview, actions)
			else -> ShortsFeed(state, imageLoader, actions)
		}
	}
	}
}

@Composable
private fun androidx.compose.foundation.layout.BoxScope.Message(text: String) {
	// Scrollable, so a pull down still reaches the refresh when there is nothing to list
	Box(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), contentAlignment = Alignment.Center) {
		Text(
			text,
			modifier = Modifier.padding(32.dp),
			style = MaterialTheme.typography.bodyMedium,
			color = MaterialTheme.colorScheme.onSurfaceVariant,
		)
	}
}

// ---- Anime & TV: a YouTube-style feed of episodes ----------------------------------------------------------

@OptIn(FlowPreview::class)
@Composable
private fun EpisodeFeed(
	state: CatalogueState,
	imageLoader: ImageLoader,
	autoplay: String,
	active: Boolean,
	resolvePreview: suspend (CatalogueCard) -> List<PreviewCandidate>,
	actions: CatalogueActions,
) {
	val context = LocalContext.current
	val listState = rememberLazyListState()
	val cards = state.cards
	val preview = remember { CataloguePreview(context, resolvePreview) }
	DisposableEffect(Unit) { onDispose { preview.release() } }

	// The card nearest the middle of the screen is the one in focus
	val focusedKey by remember {
		derivedStateOf {
			val info = listState.layoutInfo
			val middle = (info.viewportStartOffset + info.viewportEndOffset) / 2
			info.visibleItemsInfo.minByOrNull { abs(it.offset + it.size / 2 - middle) }?.key as? String
		}
	}
	LaunchedEffect(listState) {
		snapshotFlow { listState.firstVisibleItemIndex }.collect { actions.onVisible(it) }
	}
	// A preview starts once the feed has been still for half a second, and stops the moment it moves
	LaunchedEffect(autoplay, active, listState) {
		snapshotFlow {
			if (!active || !isAutoplayAllowed(context, autoplay) || listState.isScrollInProgress) null else focusedKey
		}
			.distinctUntilChanged()
			.debounce { if (it == null) 0L else 400L }
			.collectLatest { key -> preview.play(cards.firstOrNull { it.key == key }) }
	}

	LazyColumn(state = listState, modifier = Modifier.fillMaxSize()) {
		items(cards, key = { it.key }) { card ->
			EpisodeCard(card, imageLoader, preview, actions)
		}
		if (state.isLoadingMore) {
			item(key = "more") {
				Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
					CircularProgressIndicator(Modifier.size(28.dp))
				}
			}
		}
	}
}

@Composable
private fun EpisodeCard(
	card: CatalogueCard,
	imageLoader: ImageLoader,
	preview: CataloguePreview,
	actions: CatalogueActions,
) {
	val ctx = LocalContext.current
	val episode = card.episode
	// The episode's own image when the extension gives one, else a frame of its stream, else the widest art
	val thumb = (episode?.let { AnimeEpisodeMeta.previews[it.id] }) ?: card.thumb
		?: card.manga.largeCoverUrl ?: card.manga.coverUrl
	val playing = preview.readyKey == card.key
	Column(
		Modifier
			.fillMaxWidth()
			.clickable { if (episode != null) actions.onPlayEpisode(card) else actions.onOpenDetails(card) }
			.padding(bottom = 18.dp),
	) {
		Box(
			Modifier
				.fillMaxWidth()
				.padding(horizontal = 8.dp)
				.aspectRatio(16f / 9f)
				.clip(RoundedCornerShape(16.dp))
				.background(MaterialTheme.colorScheme.surfaceContainerHighest),
		) {
			AsyncImage(
				model = remember(thumb, card.manga.source) {
					ImageRequest.Builder(ctx).data(thumb).crossfade(true).mangaSourceExtra(card.manga.source).build()
				},
				imageLoader = imageLoader,
				contentDescription = null,
				contentScale = ContentScale.Crop,
				modifier = Modifier.matchParentSize(),
			)
			// Only the focused card owns the player surface; everyone else keeps just the thumbnail
			if (card.key == preview.focusKey) {
				AndroidView(
					factory = { c ->
						// A texture view (see the layout) so the video can fade in over the thumbnail
						(LayoutInflater.from(c).inflate(R.layout.view_catalogue_preview, null) as PlayerView).apply {
							player = preview.player
						}
					},
					onRelease = { it.player = null },
					modifier = Modifier.matchParentSize().alpha(if (playing) 1f else 0f),
				)
			}
			if (episode != null) {
				Text(
					AnimePlaybackSession.episodeLabel(episode),
					color = Color.White,
					fontSize = 12.sp,
					fontWeight = FontWeight.SemiBold,
					modifier = Modifier
						.align(Alignment.BottomEnd)
						.padding(8.dp)
						.clip(RoundedCornerShape(6.dp))
						.background(Color(0xB3000000))
						.padding(horizontal = 6.dp, vertical = 2.dp),
				)
			}
			if (card.details == CatalogueCard.DETAILS_LOADING) {
				CircularProgressIndicator(Modifier.align(Alignment.Center).size(26.dp), color = Color.White, strokeWidth = 2.dp)
			}
		}
		Row(Modifier.padding(start = 12.dp, end = 12.dp, top = 10.dp), verticalAlignment = Alignment.Top) {
			AsyncImage(
				model = remember(card.manga.coverUrl, card.manga.source) {
					ImageRequest.Builder(ctx).data(card.manga.coverUrl).crossfade(true).mangaSourceExtra(card.manga.source).build()
				},
				imageLoader = imageLoader,
				contentDescription = null,
				contentScale = ContentScale.Crop,
				modifier = Modifier.size(40.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceContainerHighest),
			)
			Spacer(Modifier.width(12.dp))
			Column(Modifier.weight(1f)) {
				val episodeTitle = episode?.title?.takeIf { it.isNotBlank() }
				Text(
					episodeTitle ?: card.manga.title,
					style = MaterialTheme.typography.titleSmall,
					maxLines = 2,
					overflow = TextOverflow.Ellipsis,
				)
				// Channel line: the anime, its season, and where it comes from
				Text(
					listOfNotNull(card.manga.title.takeIf { episodeTitle != null }, card.seasonLabel, card.sourceTitle)
						.joinToString(" · "),
					style = MaterialTheme.typography.bodySmall,
					color = MaterialTheme.colorScheme.onSurfaceVariant,
					maxLines = 1,
					overflow = TextOverflow.Ellipsis,
				)
			}
		}
	}
}

// ---- Manga / webtoon / novel: a shorts-style vertical pager ---------------------------------------------------

@Composable
private fun ShortsFeed(state: CatalogueState, imageLoader: ImageLoader, actions: CatalogueActions) {
	val cards = state.cards
	val pager = rememberPagerState(pageCount = { cards.size })
	LaunchedEffect(pager) {
		snapshotFlow { pager.currentPage }.collect { actions.onVisible(it) }
	}
	// beyondViewportPageCount = 1 composes the next card early, so its pages are already decoded when it arrives
	VerticalPager(state = pager, modifier = Modifier.fillMaxSize(), beyondViewportPageCount = 1, key = { cards[it].key }) { index ->
		val card = cards[index]
		if (state.mode == HomeMode.NOVEL) {
			NovelShort(card, imageLoader, actions, speaking = state.speakingKey == card.key)
		} else {
			MangaShort(card, imageLoader, actions)
		}
	}
}

@Composable
private fun MangaShort(card: CatalogueCard, imageLoader: ImageLoader, actions: CatalogueActions) {
	val ctx = LocalContext.current
	// The cover first, then the first chapter's pages once they have loaded
	val images = remember(card.pages, card.manga.coverUrl) {
		listOfNotNull(card.manga.coverUrl) + card.pages
	}
	// A webtoon is the cover and then one strip that scrolls, like the reader's webtoon mode; anything else pages
	val pageCount = if (card.webtoon) (images.size - card.pages.size + 1) else images.size.coerceAtLeast(1)
	Column(Modifier.fillMaxSize().background(Color.Black)) {
		Box(Modifier.weight(1f).fillMaxWidth()) {
			val inner = rememberPagerState(pageCount = { pageCount })
			HorizontalPager(state = inner, modifier = Modifier.fillMaxSize()) { i ->
				if (card.webtoon && i == pageCount - 1) {
					WebtoonStrip(card, imageLoader)
				} else {
					AsyncImage(
						model = remember(images.getOrNull(i), card.manga.source) {
							ImageRequest.Builder(ctx).data(images.getOrNull(i)).crossfade(true).mangaSourceExtra(card.manga.source).build()
						},
						imageLoader = imageLoader,
						contentDescription = null,
						contentScale = ContentScale.Fit,
						// Pinned to the top: a centred cover left a band of nothing above it
						alignment = Alignment.TopCenter,
						modifier = Modifier.fillMaxSize(),
					)
				}
			}
			if (card.details == CatalogueCard.DETAILS_LOADING) {
				CircularProgressIndicator(Modifier.align(Alignment.TopEnd).padding(16.dp).size(22.dp), color = Color.White, strokeWidth = 2.dp)
			}
			if (pageCount > 1) {
				Text(
					"${inner.currentPage + 1}/$pageCount",
					color = Color.White,
					fontSize = 12.sp,
					modifier = Modifier.align(Alignment.TopStart).padding(16.dp)
						.clip(RoundedCornerShape(8.dp)).background(Color(0x99000000)).padding(horizontal = 8.dp, vertical = 2.dp),
				)
			}
		}
		ShortInfo(card, primaryLabel = "Read", onPrimary = { actions.onRead(card) }, secondaryLabel = "Details") {
			actions.onOpenDetails(card)
		}
	}
}

/**
 * The first pages of a webtoon, one under the other at full width, scrolled like the reader's webtoon mode.
 *
 * A page has no height until it has loaded. Left like that, the pages that load first push the list along and
 * it ended up part-way down the chapter instead of at page one. So every page holds a placeholder height until
 * its real proportions are known, and those are remembered, which keeps the first page where it is.
 */
@Composable
private fun WebtoonStrip(card: CatalogueCard, imageLoader: ImageLoader) {
	val ctx = LocalContext.current
	val ratios = remember(card.key) { mutableStateMapOf<String, Float>() }
	LazyColumn(Modifier.fillMaxSize()) {
		items(card.pages) { url ->
			val ratio = ratios[url]
			AsyncImage(
				model = remember(url, card.manga.source) {
					// Full resolution: a strip page is read at screen width, so nothing may shrink it first
					ImageRequest.Builder(ctx).data(url).size(Size.ORIGINAL).crossfade(true)
						.mangaSourceExtra(card.manga.source).build()
				},
				imageLoader = imageLoader,
				contentDescription = null,
				contentScale = ContentScale.FillWidth,
				filterQuality = FilterQuality.High,
				onSuccess = { success ->
					val size = success.painter.intrinsicSize
					if (size.width > 0f && size.height > 0f) ratios[url] = size.width / size.height
				},
				modifier = Modifier.fillMaxWidth().then(
					if (ratio != null) Modifier.aspectRatio(ratio) else Modifier.height(WEBTOON_PLACEHOLDER_HEIGHT),
				),
			)
		}
	}
}

private val WEBTOON_PLACEHOLDER_HEIGHT = 520.dp

@Composable
private fun NovelShort(card: CatalogueCard, imageLoader: ImageLoader, actions: CatalogueActions, speaking: Boolean) {
	val ctx = LocalContext.current
	Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface)) {
		Column(Modifier.weight(1f).fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 12.dp)) {
			Row(verticalAlignment = Alignment.CenterVertically) {
				AsyncImage(
					model = remember(card.manga.coverUrl, card.manga.source) {
						ImageRequest.Builder(ctx).data(card.manga.coverUrl).crossfade(true).mangaSourceExtra(card.manga.source).build()
					},
					imageLoader = imageLoader,
					contentDescription = null,
					contentScale = ContentScale.Crop,
					modifier = Modifier.width(72.dp).height(104.dp).clip(RoundedCornerShape(10.dp))
						.background(MaterialTheme.colorScheme.surfaceContainerHighest),
				)
				Spacer(Modifier.width(14.dp))
				Column {
					Text(
						card.manga.title,
						style = MaterialTheme.typography.titleLarge,
						color = MaterialTheme.colorScheme.onSurface,
						maxLines = 3,
						overflow = TextOverflow.Ellipsis,
					)
					card.episode?.title?.takeIf { it.isNotBlank() }?.let {
						Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary, maxLines = 2)
					}
				}
			}
			Spacer(Modifier.height(16.dp))
			// The start of the chapter, readable and scrollable; Listen reads the whole of it aloud
			Box(Modifier.weight(1f).fillMaxWidth()) {
				val excerpt = card.excerpt
				when {
					excerpt != null -> Text(
						excerpt,
						style = MaterialTheme.typography.bodyLarge,
						color = MaterialTheme.colorScheme.onSurface,
						lineHeight = 28.sp,
						modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
					)
					card.details == CatalogueCard.DETAILS_FAILED || card.details == CatalogueCard.DETAILS_DONE ->
						Text("No preview available.", color = MaterialTheme.colorScheme.onSurfaceVariant)
					else -> CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
				}
			}
		}
		ShortInfo(
			card,
			primaryLabel = "Read",
			onPrimary = { actions.onRead(card) },
			secondaryLabel = if (speaking) "Pause" else "Listen",
			onDarkSurface = false,
		) {
			actions.onListen(card)
		}
	}
}

/** Title, source and the two buttons, directly under whatever the card shows. */
@Composable
private fun ShortInfo(
	card: CatalogueCard,
	primaryLabel: String,
	onPrimary: () -> Unit,
	secondaryLabel: String,
	onDarkSurface: Boolean = true,
	onSecondary: () -> Unit,
) {
	val titleColor = if (onDarkSurface) Color.White else MaterialTheme.colorScheme.onSurface
	val subColor = if (onDarkSurface) Color(0xCCFFFFFF) else MaterialTheme.colorScheme.onSurfaceVariant
	Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 14.dp)) {
		Text(card.manga.title, color = titleColor, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
		Text(
			listOfNotNull(card.sourceTitle, card.episode?.title?.takeIf { it.isNotBlank() }).joinToString(" · "),
			color = subColor,
			style = MaterialTheme.typography.bodySmall,
			maxLines = 1,
			overflow = TextOverflow.Ellipsis,
		)
		Spacer(Modifier.height(10.dp))
		Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
			Button(onClick = onPrimary) { Text(primaryLabel) }
			OutlinedButton(onClick = onSecondary) { Text(secondaryLabel, color = titleColor) }
		}
	}
}

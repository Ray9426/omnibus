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
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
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
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.collectLatest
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
)

private fun isAutoplayAllowed(context: Context, mode: String): Boolean = when (mode) {
	AppSettings.CATALOGUE_AUTOPLAY_OFF -> false
	AppSettings.CATALOGUE_AUTOPLAY_ALWAYS -> true
	else -> {
		val cm = context.getSystemService(ConnectivityManager::class.java)
		cm != null && !cm.isActiveNetworkMetered
	}
}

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
	Box(modifier.fillMaxSize()) {
		when {
			state.noSources -> Message("No extensions installed for this mode yet.\nAdd some from the extension settings.")
			state.isLoading && state.cards.isEmpty() -> CircularProgressIndicator(Modifier.align(Alignment.Center))
			state.failed && state.cards.isEmpty() -> Message("Nothing loaded. Pull the tab again or check your connection.")
			state.mode == HomeMode.ANIME ->
				EpisodeFeed(state, imageLoader, autoplay, active, resolvePreview, actions)
			else -> ShortsFeed(state, imageLoader, actions)
		}
	}
}

@Composable
private fun androidx.compose.foundation.layout.BoxScope.Message(text: String) {
	Text(
		text,
		modifier = Modifier.align(Alignment.Center).padding(32.dp),
		style = MaterialTheme.typography.bodyMedium,
		color = MaterialTheme.colorScheme.onSurfaceVariant,
	)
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
	// The episode's own image when the extension gives one, else the widest art the title has
	val thumb = (episode?.let { AnimeEpisodeMeta.previews[it.id] }) ?: card.manga.largeCoverUrl ?: card.manga.coverUrl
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
		if (state.mode == HomeMode.NOVEL) NovelShort(card, imageLoader, actions) else MangaShort(card, imageLoader, actions)
	}
}

@Composable
private fun MangaShort(card: CatalogueCard, imageLoader: ImageLoader, actions: CatalogueActions) {
	val ctx = LocalContext.current
	// The cover first, then the newest chapter's first pages once they have loaded
	val images = remember(card.pages, card.manga.coverUrl) {
		listOfNotNull(card.manga.coverUrl) + card.pages
	}
	Box(Modifier.fillMaxSize().background(Color.Black)) {
		val inner = rememberPagerState(pageCount = { images.size.coerceAtLeast(1) })
		HorizontalPager(state = inner, modifier = Modifier.fillMaxSize()) { i ->
			AsyncImage(
				model = remember(images.getOrNull(i), card.manga.source) {
					ImageRequest.Builder(ctx).data(images.getOrNull(i)).crossfade(true).mangaSourceExtra(card.manga.source).build()
				},
				imageLoader = imageLoader,
				contentDescription = null,
				contentScale = ContentScale.Fit,
				modifier = Modifier.fillMaxSize(),
			)
		}
		if (card.details == CatalogueCard.DETAILS_LOADING) {
			CircularProgressIndicator(Modifier.align(Alignment.TopEnd).padding(16.dp).size(22.dp), color = Color.White, strokeWidth = 2.dp)
		}
		ShortOverlay(card, actions, primaryLabel = "Read", onPrimary = { actions.onRead(card) }, secondaryLabel = "Details") {
			actions.onOpenDetails(card)
		}
		if (images.size > 1) {
			Text(
				"${inner.currentPage + 1}/${images.size}",
				color = Color.White,
				fontSize = 12.sp,
				modifier = Modifier.align(Alignment.TopStart).padding(16.dp)
					.clip(RoundedCornerShape(8.dp)).background(Color(0x99000000)).padding(horizontal = 8.dp, vertical = 2.dp),
			)
		}
	}
}

@Composable
private fun NovelShort(card: CatalogueCard, imageLoader: ImageLoader, actions: CatalogueActions) {
	val ctx = LocalContext.current
	Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface)) {
		Column(Modifier.fillMaxSize().padding(start = 20.dp, end = 20.dp, top = 24.dp, bottom = 150.dp)) {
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
					Text(card.manga.title, style = MaterialTheme.typography.titleLarge, maxLines = 3, overflow = TextOverflow.Ellipsis)
					card.episode?.title?.takeIf { it.isNotBlank() }?.let {
						Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary, maxLines = 2)
					}
				}
			}
			Spacer(Modifier.height(20.dp))
			when {
				card.excerpt != null -> Text(
					card.excerpt,
					style = MaterialTheme.typography.bodyLarge,
					lineHeight = 28.sp,
					overflow = TextOverflow.Ellipsis,
				)
				card.details == CatalogueCard.DETAILS_FAILED -> Text("No preview available.", color = MaterialTheme.colorScheme.onSurfaceVariant)
				else -> CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
			}
		}
		ShortOverlay(card, actions, primaryLabel = "Read", onPrimary = { actions.onRead(card) }, secondaryLabel = "Listen") {
			actions.onListen(card)
		}
	}
}

@Composable
private fun androidx.compose.foundation.layout.BoxScope.ShortOverlay(
	card: CatalogueCard,
	actions: CatalogueActions,
	primaryLabel: String,
	onPrimary: () -> Unit,
	secondaryLabel: String,
	onSecondary: () -> Unit,
) {
	Column(
		Modifier
			.align(Alignment.BottomStart)
			.fillMaxWidth()
			.background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xCC000000))))
			.padding(start = 16.dp, end = 16.dp, top = 40.dp, bottom = 16.dp),
	) {
		Text(card.manga.title, color = Color.White, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
		Text(
			listOfNotNull(card.sourceTitle, card.episode?.title?.takeIf { it.isNotBlank() }).joinToString(" · "),
			color = Color(0xCCFFFFFF),
			style = MaterialTheme.typography.bodySmall,
			maxLines = 1,
			overflow = TextOverflow.Ellipsis,
		)
		Spacer(Modifier.height(10.dp))
		Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
			Button(onClick = onPrimary) { Text(primaryLabel) }
			OutlinedButton(onClick = onSecondary) { Text(secondaryLabel, color = Color.White) }
		}
	}
}

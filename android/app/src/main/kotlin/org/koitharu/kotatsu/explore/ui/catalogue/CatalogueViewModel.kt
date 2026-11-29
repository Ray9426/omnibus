package org.koitharu.kotatsu.explore.ui.catalogue

import android.content.Context
import androidx.core.text.HtmlCompat
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.koitharu.kotatsu.anime.AnimeEpisodeFilters
import org.koitharu.kotatsu.anime.AnimeMangaRepository
import org.koitharu.kotatsu.anime.AnimeStream
import org.koitharu.kotatsu.anime.player.AnimeStreamAutoPicker
import org.koitharu.kotatsu.anime.player.AnimeStreamProbe
import org.koitharu.kotatsu.anime.player.StreamKind
import org.koitharu.kotatsu.core.parser.MangaRepository
import org.koitharu.kotatsu.core.prefs.AppSettings
import org.koitharu.kotatsu.home.ui.model.HomeMode
import org.koitharu.kotatsu.parsers.model.Manga
import org.koitharu.kotatsu.parsers.model.MangaChapter
import org.koitharu.kotatsu.parsers.model.MangaListFilter
import org.koitharu.kotatsu.parsers.model.MangaSource
import org.koitharu.kotatsu.parsers.model.SortOrder
import javax.inject.Inject

/**
 * One card of the Catalogue. In Anime / TV & Movies it stands for the newest episode of a title (thumbnail,
 * "anime · Season N" as the channel line); in Manga / Webtoon it carries the first pages of the newest chapter;
 * in Novel it carries an excerpt of the newest chapter. Everything below [manga] is filled in lazily, only for
 * cards near the screen, because each needs a details call.
 */
data class CatalogueCard(
	val key: String,
	val manga: Manga,
	val sourceTitle: String,
	val details: Int = DETAILS_NONE,
	val episode: MangaChapter? = null,
	/** "Season 2" when the episode names one, else null. */
	val seasonLabel: String? = null,
	val chapterCount: Int = 0,
	/** Manga: resolved image URLs of the newest chapter's first pages. */
	val pages: List<String> = emptyList(),
	/** Novel: plain-text start of the newest chapter. */
	val excerpt: String? = null,
) {
	companion object {
		const val DETAILS_NONE = 0
		const val DETAILS_LOADING = 1
		const val DETAILS_DONE = 2
		const val DETAILS_FAILED = 3
	}
}

data class CatalogueState(
	val mode: HomeMode = HomeMode.ANIME,
	val tvMovies: Boolean = false,
	val cards: List<CatalogueCard> = emptyList(),
	val isLoading: Boolean = false,
	val isLoadingMore: Boolean = false,
	val noSources: Boolean = false,
	val failed: Boolean = false,
)

@HiltViewModel
class CatalogueViewModel @Inject constructor(
	private val repositoryFactory: MangaRepository.Factory,
	private val settings: AppSettings,
	@ApplicationContext private val appContext: Context,
) : ViewModel() {

	private val mutableState = MutableStateFlow(CatalogueState())
	val state: StateFlow<CatalogueState> = mutableState.asStateFlow()

	private var sources: List<Pair<MangaSource, String>> = emptyList()

	private val mutableFilters = MutableStateFlow(CatalogueFilters())
	val filters: StateFlow<CatalogueFilters> = mutableFilters.asStateFlow()

	fun setFilters(value: CatalogueFilters) {
		if (value == mutableFilters.value) return
		mutableFilters.value = value
		refresh()
	}
	private var loadedKey: String? = null
	private var feedJob: Job? = null
	private val offsets = HashMap<String, Int>()
	private val detailJobs = HashMap<String, Job>()

	// Details calls are heavy (each hits the extension's site); never run more than a few at once
	private val detailGate = Semaphore(3)

	/**
	 * Called by the fragment whenever the installed sources of the active mode change. Reloads only when the
	 * mode or the set of sources actually differs, so switching tabs back and forth keeps the feed.
	 */
	fun setSources(mode: HomeMode, tvMovies: Boolean, list: List<Pair<MangaSource, String>>) {
		val key = "$mode|$tvMovies|${mutableFilters.value}|" + list.joinToString(",") { it.first.name }
		sources = list
		if (key == loadedKey) return
		loadedKey = key
		feedJob?.cancel()
		detailJobs.values.forEach { it.cancel() }
		detailJobs.clear()
		offsets.clear()
		mutableState.value = CatalogueState(mode = mode, tvMovies = tvMovies, isLoading = list.isNotEmpty(), noSources = list.isEmpty())
		if (list.isNotEmpty()) loadFeed(reset = true)
	}

	fun refresh() {
		loadedKey = null
		val s = mutableState.value
		setSources(s.mode, s.tvMovies, sources)
	}

	fun loadMore() {
		val s = mutableState.value
		if (s.isLoading || s.isLoadingMore || sources.isEmpty()) return
		loadFeed(reset = false)
	}

	private fun loadFeed(reset: Boolean) {
		feedJob?.cancel()
		feedJob = viewModelScope.launch {
			if (!reset) mutableState.update { it.copy(isLoadingMore = true) }
			// A handful of sources is plenty for a feed, and keeps the number of site requests small
			val picked = sources.take(MAX_SOURCES)
			val hideAdult = settings.isHomeHideNsfw
			val batches: List<List<CatalogueCard>> = coroutineScope {
				picked.map { (source, title) ->
					async(Dispatchers.IO) {
						runCatching {
							withTimeout(LIST_TIMEOUT_MS) {
								val repo = repositoryFactory.create(source)
								val offset = offsets[source.name] ?: 0
								// Newest first where the extension supports it, otherwise its popular list
								val f = mutableFilters.value
								val filter = f.query.takeIf { it.isNotBlank() }?.let { MangaListFilter(query = it) }
								val first = if (f.sort == CatalogueFilters.Sort.POPULAR) SortOrder.POPULARITY else SortOrder.UPDATED
								val second = if (first == SortOrder.UPDATED) SortOrder.POPULARITY else SortOrder.UPDATED
								val list = runCatching { repo.getList(offset, first, filter) }.getOrDefault(emptyList())
									.ifEmpty { repo.getList(offset, second, filter) }
								offsets[source.name] = offset + list.size
								list.asSequence()
									.filter { !(hideAdult && it.isNsfw) }
									.take(PER_SOURCE)
									.map { CatalogueCard(key = "${source.name}|${it.id}", manga = it, sourceTitle = title) }
									.toList()
							}
						}.getOrDefault(emptyList())
					}
				}.awaitAll()
			}
			// Interleave sources so one extension never fills the first screens
			val merged = ArrayList<CatalogueCard>()
			var i = 0
			while (batches.any { i < it.size }) {
				batches.forEach { b -> b.getOrNull(i)?.let(merged::add) }
				i++
			}
			mutableState.update { cur ->
				val known = cur.cards.mapTo(HashSet()) { it.key }
				val all = if (reset) merged else cur.cards + merged.filter { it.key !in known }
				cur.copy(cards = all, isLoading = false, isLoadingMore = false, failed = all.isEmpty())
			}
			// The first screens need their details at once
			ensureDetails(0)
		}
	}

	/** Loads details for the cards at [index] and the few after it; call as the feed scrolls. */
	fun ensureDetails(index: Int) {
		val cards = mutableState.value.cards
		if (cards.isEmpty()) return
		val from = (index - 1).coerceAtLeast(0)
		val to = (index + AHEAD).coerceAtMost(cards.lastIndex)
		for (i in from..to) {
			val card = cards[i]
			if (card.details != CatalogueCard.DETAILS_NONE) continue
			patch(card.key) { it.copy(details = CatalogueCard.DETAILS_LOADING) }
			detailJobs[card.key] = viewModelScope.launch(Dispatchers.IO) {
				val loaded = detailGate.withPermit {
					runCatching { withTimeout(DETAILS_TIMEOUT_MS) { loadDetails(card) } }.getOrNull()
				}
				patch(card.key) { loaded ?: it.copy(details = CatalogueCard.DETAILS_FAILED) }
			}
		}
		if (index >= cards.size - 4) loadMore()
	}

	private suspend fun loadDetails(card: CatalogueCard): CatalogueCard {
		val repo = repositoryFactory.create(card.manga.source)
		val full = repo.getDetails(card.manga)
		val chapters = full.chapters.orEmpty()
		// Extensions list oldest first here, so the newest is last
		val latest = chapters.lastOrNull() ?: return card.copy(manga = full, details = CatalogueCard.DETAILS_FAILED)
		val base = card.copy(
			manga = full,
			details = CatalogueCard.DETAILS_DONE,
			episode = latest,
			chapterCount = chapters.size,
			seasonLabel = AnimeEpisodeFilters.seasonOf(latest)?.let { AnimeEpisodeFilters.seasonLabel(it) },
		)
		return when (mutableState.value.mode) {
			HomeMode.ANIME -> base
			HomeMode.MANGA -> {
				val pages = runCatching { repo.getPages(full, latest) }.getOrDefault(emptyList())
					.take(MANGA_PREVIEW_PAGES)
					.mapNotNull { page -> runCatching { repo.getPageUrl(page) }.getOrNull() }
				base.copy(pages = pages)
			}
			HomeMode.NOVEL -> {
				val html = runCatching { repo.getChapterHtml(latest) }.getOrNull()
				base.copy(excerpt = html?.let(::excerptOf))
			}
		}
	}

	private fun excerptOf(html: String): String? =
		HtmlCompat.fromHtml(html, HtmlCompat.FROM_HTML_MODE_COMPACT).toString()
			.replace(Regex("\\s+"), " ").trim().take(EXCERPT_CHARS).takeIf { it.isNotBlank() }

	private fun patch(key: String, transform: (CatalogueCard) -> CatalogueCard) {
		mutableState.update { cur ->
			cur.copy(cards = cur.cards.map { if (it.key == key) transform(it) else it })
		}
	}

	/**
	 * The stream a muted preview should use: the same pick the player would make on its own (saved quality and
	 * Sub / Dub), so a preview never shows something the episode page would not. Null when none resolves.
	 */
	internal suspend fun resolvePreview(card: CatalogueCard): List<PreviewCandidate> = withContext(Dispatchers.IO) {
		val episode = card.episode ?: return@withContext emptyList()
		val repo = repositoryFactory.create(card.manga.source) as? AnimeMangaRepository ?: return@withContext emptyList()
		val streams = runCatching { withTimeout(STREAM_TIMEOUT_MS) { repo.getStreams(episode) } }.getOrDefault(emptyList())
		// The best few, each probed so an extension-less HLS URL is not mistaken for a plain file
		AnimeStreamAutoPicker.order(appContext, streams, null).take(PREVIEW_CANDIDATES).mapNotNull { i ->
			val stream = streams[i]
			val probe = runCatching { AnimeStreamProbe.probe(stream) }.getOrNull()
			if (probe == null || probe.kind == StreamKind.ERROR) null else PreviewCandidate(stream, probe.kind)
		}
	}

	/** True while the Catalogue tab is on screen; previews (and their sound) stop the moment it is not. */
	val isActive = MutableStateFlow(false)

	private companion object {
		const val MAX_SOURCES = 8
		const val PER_SOURCE = 10
		const val AHEAD = 2
		const val MANGA_PREVIEW_PAGES = 5
		const val EXCERPT_CHARS = 700
		const val LIST_TIMEOUT_MS = 15_000L
		const val DETAILS_TIMEOUT_MS = 20_000L
		const val STREAM_TIMEOUT_MS = 20_000L
		const val PREVIEW_CANDIDATES = 3
	}
}

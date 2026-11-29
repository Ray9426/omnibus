package org.koitharu.kotatsu.explore.ui.catalogue

import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import androidx.core.text.HtmlCompat
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import eu.kanade.tachiyomi.network.NetworkHelper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import org.koitharu.kotatsu.anime.AnimeEpisodeFilters
import org.koitharu.kotatsu.anime.AnimeEpisodeMeta
import org.koitharu.kotatsu.anime.AnimeMangaRepository
import org.koitharu.kotatsu.anime.AnimeStream
import org.koitharu.kotatsu.anime.player.AnimeStreamAutoPicker
import org.koitharu.kotatsu.anime.player.AnimeStreamProbe
import org.koitharu.kotatsu.anime.player.AnimeStreamProxy
import org.koitharu.kotatsu.anime.player.StreamKind
import org.koitharu.kotatsu.core.parser.MangaRepository
import org.koitharu.kotatsu.core.prefs.AppSettings
import org.koitharu.kotatsu.core.prefs.ReaderMode
import org.koitharu.kotatsu.home.ui.model.HomeMode
import org.koitharu.kotatsu.parsers.model.Manga
import org.koitharu.kotatsu.parsers.model.MangaChapter
import org.koitharu.kotatsu.metadata.DiscoverSort
import org.koitharu.kotatsu.metadata.DiscoverTags
import org.koitharu.kotatsu.parsers.model.ContentType
import org.koitharu.kotatsu.parsers.model.MangaListFilter
import org.koitharu.kotatsu.parsers.model.MangaState
import org.koitharu.kotatsu.parsers.model.MangaTag
import org.koitharu.kotatsu.parsers.model.MangaSource
import org.koitharu.kotatsu.parsers.model.SortOrder
import org.koitharu.kotatsu.reader.domain.DetectReaderModeUseCase
import org.koitharu.kotatsu.reader.ui.tts.ReaderTts
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject

/**
 * One card of the Catalogue. In Anime / TV & Movies it stands for the first episode of a title (thumbnail,
 * "anime · Season N" as the channel line); in Manga / Webtoon it carries the first pages of the first chapter;
 * in Novel it carries the start of the first chapter. Everything below [manga] is filled in lazily, only for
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
	/** Novel: plain-text start of the first chapter. */
	val excerpt: String? = null,
	/** Manga: the title reads as a webtoon (the app's own reader-mode detection), so its pages scroll as a strip. */
	val webtoon: Boolean = false,
	/** Anime: a frame grabbed from the episode's own stream, as a file:// uri. Null until (unless) one is made. */
	val thumb: String? = null,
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
	/** The card whose chapter is being read aloud right now, if any. */
	val speakingKey: String? = null,
)

@HiltViewModel
class CatalogueViewModel @Inject constructor(
	private val repositoryFactory: MangaRepository.Factory,
	private val settings: AppSettings,
	private val detectReaderMode: DetectReaderModeUseCase,
	private val tts: ReaderTts,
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

	// Grabbing a frame from a stream is heavier still (stream lookup plus a decode), so fewer at a time
	private val thumbGate = Semaphore(2)

	// Work that blocks in the platform (frame decoding) lives here, so a timeout can walk away from it
	private val frameScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
	private val thumbDir: File by lazy { File(appContext.cacheDir, "catalogue_thumbs").apply { mkdirs() } }

	/** The whole plain text of each novel card's chapter, kept out of the card so state stays cheap to compare. */
	private val fullTexts = ConcurrentHashMap<String, String>()

	/** The card the text-to-speech was started from; it stays set while paused. */
	private val listeningKey = MutableStateFlow<String?>(null)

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
		fullTexts.clear()
		stopListening()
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
								// The order asked for where the extension offers it, otherwise the nearest it has
								val f = mutableFilters.value
								val plan = planFor(repo, f)
								val orders = orderCandidates(f.sort).let { all ->
									(all.filter { it in repo.sortOrders } + all).distinct()
								}
								val list = runCatching { repo.getList(offset, orders[0], plan.filter) }.getOrDefault(emptyList())
									.ifEmpty { repo.getList(offset, orders[1], plan.filter) }
								offsets[source.name] = offset + list.size
								list.asSequence()
									.filter { !(hideAdult && it.isNsfw) }
									.filter(plan::accepts)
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
		// Moving on to another card ends the reading aloud
		listeningKey.value?.let { if (cards.getOrNull(index)?.key != it) stopListening() }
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
				if (loaded != null && mutableState.value.mode == HomeMode.ANIME) loadThumb(loaded)
			}
		}
		if (index >= cards.size - 4) loadMore()
	}

	// ---- Filters: Discover's terms mapped onto each source ----------------------------------------------------

	/** The sort orders to try for a Discover sort, best match first. */
	private fun orderCandidates(sort: DiscoverSort): List<SortOrder> = when (sort) {
		DiscoverSort.TRENDING -> listOf(SortOrder.UPDATED, SortOrder.POPULARITY)
		DiscoverSort.POPULAR -> listOf(SortOrder.POPULARITY, SortOrder.UPDATED)
		DiscoverSort.SCORE -> listOf(SortOrder.RATING, SortOrder.POPULARITY)
		DiscoverSort.NEWEST -> listOf(SortOrder.NEWEST, SortOrder.UPDATED)
		DiscoverSort.TITLE -> listOf(SortOrder.ALPHABETICAL, SortOrder.POPULARITY)
	}

	/**
	 * What one source is asked for, and what is checked on what it sends back. Genres, status, format and year go
	 * to the source when it can filter on them; whatever it cannot is applied to the titles that come back, using
	 * the genres and status the list carries. A title that carries nothing to judge by is kept rather than lost.
	 */
	private class FilterPlan(
		val filter: MangaListFilter?,
		private val mustHave: List<String>,
		private val mustNotHave: List<String>,
		private val state: MangaState?,
	) {

		fun accepts(manga: Manga): Boolean {
			val genres = manga.tags.map { it.title }
			if (genres.isNotEmpty()) {
				if (mustHave.any { term -> !DiscoverTags.matches(term, genres, emptyList()) }) return false
				if (mustNotHave.any { term -> DiscoverTags.matches(term, genres, emptyList()) }) return false
			}
			val known = manga.state
			return state == null || known == null || known == state
		}
	}

	private suspend fun planFor(repo: MangaRepository, f: CatalogueFilters): FilterPlan {
		if (!f.hasCriteria) return FilterPlan(null, emptyList(), emptyList(), null)
		val caps = repo.filterCapabilities
		val options = runCatching { repo.getFilterOptions() }.getOrNull()
		val sourceTags = options?.availableTags.orEmpty()
		fun tagFor(term: String): MangaTag? =
			sourceTags.firstOrNull { DiscoverTags.matches(term, listOf(it.title), emptyList()) }

		val serverTags = LinkedHashSet<MangaTag>()
		val checkHere = ArrayList<String>()
		for (term in f.include) {
			val tag = tagFor(term)
			// A source that filters by one tag only takes the first; the others are checked on the results
			if (tag != null && (caps.isMultipleTagsSupported || serverTags.isEmpty())) serverTags += tag else checkHere += term
		}
		val serverExclude = LinkedHashSet<MangaTag>()
		if (caps.isTagsExclusionSupported) {
			f.exclude.forEach { term -> tagFor(term)?.let { serverExclude += it } }
		}
		val state = f.status?.let(::stateOf)
		val serverState = state?.takeIf { options != null && it in options.availableStates }
		val type = f.format?.let(::typeOf)
		val serverType = type?.takeIf { options != null && it in options.availableContentTypes }
		var filter = MangaListFilter(
			tags = serverTags,
			tagsExclude = serverExclude,
			states = setOfNotNull(serverState),
			types = setOfNotNull(serverType),
		)
		f.year?.takeIf { caps.isYearSupported }?.let { filter = filter.copy(year = it) }
		return FilterPlan(
			filter = filter.takeIf { it.isNotEmpty() },
			mustHave = checkHere,
			mustNotHave = f.exclude.toList(),
			state = state.takeIf { serverState == null },
		)
	}

	private fun stateOf(status: String): MangaState? = when (status) {
		"RELEASING" -> MangaState.ONGOING
		"FINISHED" -> MangaState.FINISHED
		"NOT_YET_RELEASED" -> MangaState.UPCOMING
		"HIATUS" -> MangaState.PAUSED
		"CANCELLED" -> MangaState.ABANDONED
		else -> null
	}

	private fun typeOf(format: String): ContentType? = when (format) {
		"MANGA" -> ContentType.MANGA
		"MANHWA" -> ContentType.MANHWA
		"MANHUA" -> ContentType.MANHUA
		"ONE_SHOT" -> ContentType.ONE_SHOT
		else -> null
	}

	private suspend fun loadDetails(card: CatalogueCard): CatalogueCard {
		val repo = repositoryFactory.create(card.manga.source)
		val full = repo.getDetails(card.manga)
		val chapters = full.chapters.orEmpty()
		// A card shows where a title begins: its first episode / chapter, not the newest
		val first = firstChapter(chapters) ?: return card.copy(manga = full, details = CatalogueCard.DETAILS_FAILED)
		val base = card.copy(
			manga = full,
			details = CatalogueCard.DETAILS_DONE,
			episode = first,
			chapterCount = chapters.size,
			seasonLabel = AnimeEpisodeFilters.seasonOf(first)?.let { AnimeEpisodeFilters.seasonLabel(it) },
		)
		return when (mutableState.value.mode) {
			HomeMode.ANIME -> base
			HomeMode.MANGA -> {
				// The reader's own detection decides whether this title is a webtoon (long strips)
				val webtoon = runCatching { withTimeout(DETECT_TIMEOUT_MS) { detectReaderMode(full, null) } }
					.getOrNull() == ReaderMode.WEBTOON
				val limit = if (webtoon) WEBTOON_PREVIEW_PAGES else MANGA_PREVIEW_PAGES
				val pages = runCatching { repo.getPages(full, first) }.getOrDefault(emptyList())
					.take(limit)
					.mapNotNull { page -> runCatching { repo.getPageUrl(page) }.getOrNull() }
				base.copy(pages = pages, webtoon = webtoon && pages.isNotEmpty())
			}
			HomeMode.NOVEL -> {
				val html = runCatching { repo.getChapterHtml(first) }.getOrNull()
				val text = html?.let(::plainTextOf)
				if (text != null) fullTexts[card.key] = text
				base.copy(excerpt = text?.take(EXCERPT_CHARS))
			}
		}
	}

	/**
	 * The first chapter of a title: the lowest numbered one, whichever way the extension orders its list.
	 * When nothing is numbered the list's own first entry stands in, the same assumption the reader makes.
	 */
	private fun firstChapter(chapters: List<MangaChapter>): MangaChapter? =
		chapters.filter { it.number > 0f }.minByOrNull { it.number } ?: chapters.firstOrNull()

	/** Chapter html (or plain text) as readable text with its paragraph breaks kept. */
	private fun plainTextOf(html: String): String? {
		val raw = if (HTML_TAG.containsMatchIn(html)) {
			HtmlCompat.fromHtml(html, HtmlCompat.FROM_HTML_MODE_LEGACY).toString()
		} else {
			html
		}
		return raw.replace('\u00A0', ' ').replace("\uFFFC", "")
			.replace(INLINE_SPACE, " ")
			.replace(SPACE_AROUND_BREAK, "\n")
			.replace(BLANK_LINES, "\n\n")
			.trim()
			.takeIf { it.isNotBlank() }
	}

	// ---- Anime thumbnails: a frame of the episode's own stream ---------------------------------------------

	/**
	 * Gives an episode card a thumbnail grabbed from its stream. An image the extension supplies for the episode
	 * wins and is left alone; otherwise a frame is decoded once and kept in the cache directory.
	 */
	private suspend fun loadThumb(card: CatalogueCard) {
		val episode = card.episode ?: return
		if (AnimeEpisodeMeta.previews[episode.id] != null) return
		val uri = thumbGate.withPermit { runCatching { grabFrame(card, episode) }.getOrNull() } ?: return
		patch(card.key) { it.copy(thumb = uri) }
	}

	private suspend fun grabFrame(card: CatalogueCard, episode: MangaChapter): String? = withContext(Dispatchers.IO) {
		val file = File(thumbDir, "${episode.id}.jpg")
		if (file.length() > 0L) return@withContext "file://${file.absolutePath}"
		val repo = repositoryFactory.create(card.manga.source) as? AnimeMangaRepository ?: return@withContext null
		val streams = runCatching { withTimeout(STREAM_TIMEOUT_MS) { repo.getStreams(episode) } }
			.getOrDefault(emptyList())
		for (i in AnimeStreamAutoPicker.order(appContext, streams, null).take(PREVIEW_CANDIDATES)) {
			val stream = streams[i]
			val client = stream.client ?: Injekt.get<NetworkHelper>().client
			val headers = HashMap<String, String>()
			stream.video.headers?.let { h -> for (n in 0 until h.size) headers[h.name(n)] = h.value(n) }
			// Through the local proxy, like the player's fallback: it carries the headers and rewrites HLS playlists
			val url = AnimeStreamProxy.proxyUrl(client, stream.video.videoUrl, headers)
			val bitmap = frameAt(url) ?: continue
			val saved = runCatching {
				file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 85, it) }
			}.getOrDefault(false)
			bitmap.recycle()
			if (saved) return@withContext "file://${file.absolutePath}"
			file.delete()
		}
		null
	}

	/** One decoded frame, a little way into the video. Gives up (and walks away from the decoder) on a timeout. */
	private suspend fun frameAt(url: String): Bitmap? {
		val work = frameScope.async {
			val retriever = MediaMetadataRetriever()
			try {
				retriever.setDataSource(url, HashMap<String, String>())
				val durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
					?.toLongOrNull() ?: 0L
				val atMs = if (durationMs > 0L) minOf(FRAME_AT_MS, durationMs / 3) else FRAME_AT_MS
				val raw = retriever.getFrameAtTime(atMs * 1000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
				raw?.let(::scaledDown)
			} catch (e: Exception) {
				null
			} finally {
				runCatching { retriever.release() }
			}
		}
		val bitmap = withTimeoutOrNull(FRAME_TIMEOUT_MS) { work.await() }
		if (bitmap == null) work.cancel()
		return bitmap
	}

	private fun scaledDown(src: Bitmap): Bitmap {
		if (src.width <= THUMB_MAX_WIDTH) return src
		val height = (src.height * THUMB_MAX_WIDTH.toLong() / src.width).toInt().coerceAtLeast(1)
		val scaled = Bitmap.createScaledBitmap(src, THUMB_MAX_WIDTH, height, true)
		if (scaled !== src) src.recycle()
		return scaled
	}

	// ---- Novel: read the chapter aloud right here ----------------------------------------------------------

	/** Starts reading the card's chapter, or pauses / resumes when it is the one already being read. */
	fun listen(card: CatalogueCard) {
		if (listeningKey.value == card.key) {
			tts.toggle()
			return
		}
		val text = fullTexts[card.key] ?: card.excerpt ?: return
		tts.stop()
		listeningKey.value = card.key
		tts.setChapter(card.key.hashCode(), text)
		tts.play(0)
	}

	fun stopListening() {
		if (listeningKey.value == null) return
		listeningKey.value = null
		tts.stop()
	}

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

	init {
		// The card's Listen button follows the engine: "Pause" only while it is really speaking
		viewModelScope.launch {
			combine(listeningKey, tts.isPlaying) { key, playing -> if (playing) key else null }
				.collect { speaking -> mutableState.update { it.copy(speakingKey = speaking) } }
		}
		// A finished chapter frees the button so Listen starts it again from the top
		viewModelScope.launch {
			tts.chapterFinished.collect { listeningKey.value = null }
		}
		// Leaving the tab (or the screen) silences the reading as it does the previews
		viewModelScope.launch {
			isActive.collect { if (!it) stopListening() }
		}
	}

	override fun onCleared() {
		stopListening()
		frameScope.cancel()
		super.onCleared()
	}

	private companion object {
		const val MAX_SOURCES = 8
		const val PER_SOURCE = 10
		const val AHEAD = 2
		const val MANGA_PREVIEW_PAGES = 5
		const val WEBTOON_PREVIEW_PAGES = 10
		const val EXCERPT_CHARS = 2500
		const val LIST_TIMEOUT_MS = 15_000L
		const val DETAILS_TIMEOUT_MS = 20_000L
		const val STREAM_TIMEOUT_MS = 20_000L
		const val PREVIEW_CANDIDATES = 3
		const val DETECT_TIMEOUT_MS = 8_000L
		const val FRAME_TIMEOUT_MS = 25_000L
		const val FRAME_AT_MS = 90_000L
		const val THUMB_MAX_WIDTH = 720
		val HTML_TAG = Regex("<[a-zA-Z/!]")
		val INLINE_SPACE = Regex("[ \\t]+")
		val SPACE_AROUND_BREAK = Regex(" ?\\n ?")
		val BLANK_LINES = Regex("\\n{3,}")
	}
}

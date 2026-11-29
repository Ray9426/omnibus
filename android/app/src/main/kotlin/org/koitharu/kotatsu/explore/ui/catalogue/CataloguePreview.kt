package org.koitharu.kotatsu.explore.ui.catalogue

import android.content.Context
import android.net.Uri
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import eu.kanade.tachiyomi.network.NetworkHelper
import okhttp3.OkHttpClient
import org.koitharu.kotatsu.anime.AnimeStream
import org.koitharu.kotatsu.anime.player.AnimeStreamProxy
import org.koitharu.kotatsu.anime.player.StreamKind
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/** A stream to try for a preview, with what it really is (HLS / DASH / file) found by probing it. */
internal class PreviewCandidate(val stream: AnimeStream, val kind: StreamKind)

/**
 * One ExoPlayer shared by the whole Catalogue feed: it plays whichever card is in focus, with sound, and is
 * released with the screen. [readyKey] is the card whose first frame is on screen, so the card can fade the
 * video in over its thumbnail only once there is something to show. A stream that fails is retried through the
 * local proxy, then the next candidate is tried, then the preview quietly gives up.
 */
@Stable
internal class CataloguePreview(
	context: Context,
	private val resolve: suspend (CatalogueCard) -> List<PreviewCandidate>,
) {

	val player: ExoPlayer = ExoPlayer.Builder(context).build().apply {
		// Previews have sound, and take audio focus so music or another app pauses for them
		setAudioAttributes(
			AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(),
			true,
		)
		volume = 1f
		repeatMode = Player.REPEAT_MODE_ONE
		playWhenReady = true
	}

	/** The card whose video is rendering; null while nothing plays or the first frame is still loading. */
	var readyKey by mutableStateOf<String?>(null)
		private set

	/** The card that owns the player surface right now (its stream may still be loading). */
	var focusKey by mutableStateOf<String?>(null)
		private set

	private var candidates: List<PreviewCandidate> = emptyList()
	private var index = 0
	private var triedProxy = false

	init {
		player.addListener(object : Player.Listener {
			override fun onRenderedFirstFrame() {
				readyKey = focusKey
			}

			override fun onPlayerError(error: PlaybackException) {
				if (focusKey == null) return
				if (!triedProxy) {
					triedProxy = true
					startCurrent(useProxy = true)
				} else if (index + 1 < candidates.size) {
					index++
					triedProxy = false
					startCurrent(useProxy = false)
				} else {
					stop()
				}
			}
		})
	}

	/** Cancellation-safe: the caller runs this in collectLatest, so a newer focus cancels a slow stream lookup. */
	suspend fun play(card: CatalogueCard?) {
		stop()
		if (card == null || card.episode == null) return
		val found = resolve(card)
		if (found.isEmpty()) return
		candidates = found
		index = 0
		triedProxy = false
		focusKey = card.key
		startCurrent(useProxy = false)
	}

	fun stop() {
		readyKey = null
		focusKey = null
		candidates = emptyList()
		player.stop()
		player.clearMediaItems()
	}

	fun release() {
		stop()
		player.release()
	}

	private fun startCurrent(useProxy: Boolean) {
		val candidate = candidates.getOrNull(index) ?: return
		val stream = candidate.stream
		val video = stream.video
		val client: OkHttpClient = stream.client ?: Injekt.get<NetworkHelper>().client
		val headers = HashMap<String, String>()
		video.headers?.let { h -> for (i in 0 until h.size) headers[h.name(i)] = h.value(i) }
		val url = if (useProxy) AnimeStreamProxy.proxyUrl(client, video.videoUrl, headers) else video.videoUrl
		val factory: DataSource.Factory = if (useProxy) {
			DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true)
		} else {
			OkHttpDataSource.Factory(client)
				.setDefaultRequestProperties(headers.filterKeys { !it.equals("User-Agent", true) })
				.apply { headers.entries.firstOrNull { it.key.equals("User-Agent", true) }?.let { setUserAgent(it.value) } }
		}
		val item = MediaItem.Builder().setUri(Uri.parse(url)).apply {
			// The probe looked at the bytes, so extension-less playlist URLs still play
			when (candidate.kind) {
				StreamKind.HLS -> setMimeType(MimeTypes.APPLICATION_M3U8)
				StreamKind.DASH -> setMimeType(MimeTypes.APPLICATION_MPD)
				else -> Unit
			}
		}.build()
		player.setMediaSource(DefaultMediaSourceFactory(factory).createMediaSource(item))
		player.prepare()
	}
}

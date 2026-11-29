package org.koitharu.kotatsu.explore.ui.catalogue

import android.content.Context
import android.net.Uri
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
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
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get

/**
 * One muted ExoPlayer shared by the whole Catalogue feed: it plays whichever card is in focus and is released
 * with the screen. [readyKey] is the card whose first frame is on screen, so the card can fade the video in
 * over its thumbnail only once there is something to show.
 */
@Stable
internal class CataloguePreview(
	context: Context,
	private val resolve: suspend (CatalogueCard) -> AnimeStream?,
) {

	val player: ExoPlayer = ExoPlayer.Builder(context).build().apply {
		volume = 0f
		repeatMode = Player.REPEAT_MODE_ONE
		playWhenReady = true
	}

	/** The card whose video is rendering; null while nothing plays or the first frame is still loading. */
	var readyKey by mutableStateOf<String?>(null)
		private set

	/** The card that owns the player surface right now (its stream may still be loading). */
	var focusKey by mutableStateOf<String?>(null)
		private set

	private var currentKey: String? = null
	private var current: AnimeStream? = null
	private var triedProxy = false

	init {
		player.addListener(object : Player.Listener {
			override fun onRenderedFirstFrame() {
				readyKey = currentKey
			}

			override fun onPlayerError(error: PlaybackException) {
				// Same fallback as the player: one retry through the local proxy, then give up quietly
				val stream = current
				if (stream != null && !triedProxy) {
					triedProxy = true
					start(stream, useProxy = true)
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
		val stream = resolve(card) ?: return
		currentKey = card.key
		focusKey = card.key
		current = stream
		triedProxy = false
		start(stream, useProxy = false)
	}

	fun stop() {
		readyKey = null
		focusKey = null
		currentKey = null
		current = null
		player.stop()
		player.clearMediaItems()
	}

	fun release() {
		stop()
		player.release()
	}

	private fun start(stream: AnimeStream, useProxy: Boolean) {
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
			if (video.videoUrl.substringBefore('?').endsWith(".m3u8", true)) setMimeType(MimeTypes.APPLICATION_M3U8)
		}.build()
		player.setMediaSource(DefaultMediaSourceFactory(factory).createMediaSource(item))
		player.prepare()
	}
}

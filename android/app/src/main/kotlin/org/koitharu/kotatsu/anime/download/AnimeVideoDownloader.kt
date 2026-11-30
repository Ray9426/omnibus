package org.koitharu.kotatsu.anime.download

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import org.koitharu.kotatsu.anime.AnimeStream
import org.koitharu.kotatsu.anime.player.StreamKind
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Saves one episode's stream as a video file: a plain video file as it is, an HLS stream by fetching its
 * segments and joining them (decrypting AES-128 ones), always the best quality the playlist offers. Subtitle
 * tracks the stream carries are saved next to it. DASH and DRM-protected streams are not supported.
 *
 * Nothing here is public API of the app: it only needs the stream, a folder and a name.
 */
class AnimeVideoDownloader(private val fallbackClient: OkHttpClient) {

	/**
	 * @param onProgress (done, total): bytes for a plain file, segments for HLS; total is 0 when unknown
	 * @return the video file, named [baseName] plus the extension that suits what was downloaded
	 */
	suspend fun download(
		stream: AnimeStream,
		kind: StreamKind,
		dir: File,
		baseName: String,
		onProgress: suspend (done: Long, total: Long) -> Unit,
	): File = withContext(Dispatchers.IO) {
		val client = stream.client ?: fallbackClient
		val headers = HashMap<String, String>()
		stream.video.headers?.let { h -> for (i in 0 until h.size) headers[h.name(i)] = h.value(i) }
		val url = stream.video.videoUrl
		val file = when (kind) {
			StreamKind.PROGRESSIVE -> downloadPlain(client, headers, url, dir, baseName, onProgress)
			StreamKind.HLS -> downloadHls(client, headers, url, dir, baseName, onProgress)
			else -> throw IOException("This kind of stream cannot be downloaded")
		}
		for (track in stream.video.subtitleTracks) {
			try {
				val ext = track.url.substringBefore('?').substringAfterLast('.', "vtt").lowercase()
					.takeIf { it in SUBTITLE_EXTENSIONS } ?: "vtt"
				val lang = track.lang.replace(Regex("[^A-Za-z0-9_-]"), "_").ifBlank { "sub" }
				fetchToFile(client, headers, track.url, File(dir, "$baseName.$lang.$ext"), null)
			} catch (e: CancellationException) {
				throw e
			} catch (_: Exception) {
				// A subtitle that will not download does not fail the episode
			}
		}
		file
	}

	// ---- a plain video file -------------------------------------------------------------------------------

	private suspend fun downloadPlain(
		client: OkHttpClient,
		headers: Map<String, String>,
		url: String,
		dir: File,
		baseName: String,
		onProgress: suspend (Long, Long) -> Unit,
	): File {
		val ext = url.substringBefore('?').substringAfterLast('.', "").lowercase()
			.takeIf { it in VIDEO_EXTENSIONS } ?: "mp4"
		val target = File(dir, "$baseName.$ext")
		fetchToFile(client, headers, url, target, onProgress)
		return target
	}

	/** Streams a response to [target] through a .part file, so a half-written video never looks finished. */
	private suspend fun fetchToFile(
		client: OkHttpClient,
		headers: Map<String, String>,
		url: String,
		target: File,
		onProgress: (suspend (Long, Long) -> Unit)?,
	) {
		val part = File(target.parentFile, target.name + ".part")
		try {
			client.newCall(request(url, headers)).execute().use { response ->
				if (!response.isSuccessful) throw IOException("HTTP ${response.code}")
				val body = response.body
				val total = body.contentLength().coerceAtLeast(0L)
				var done = 0L
				body.byteStream().use { input ->
					FileOutputStream(part).use { output ->
						val buffer = ByteArray(BUFFER_SIZE)
						while (true) {
							currentCoroutineContext().ensureActive()
							val read = input.read(buffer)
							if (read < 0) break
							output.write(buffer, 0, read)
							done += read
							onProgress?.invoke(done, total)
						}
					}
				}
			}
			if (target.exists()) target.delete()
			if (!part.renameTo(target)) throw IOException("Cannot save ${target.name}")
		} catch (e: Exception) {
			part.delete()
			throw e
		}
	}

	// ---- HLS ----------------------------------------------------------------------------------------------

	private class Variant(val url: String, val bandwidth: Long, val audioGroup: String?)

	private class Segment(val url: String, val key: KeyInfo?, val sequence: Long)

	private class KeyInfo(val url: String, val iv: String?)

	private suspend fun downloadHls(
		client: OkHttpClient,
		headers: Map<String, String>,
		url: String,
		dir: File,
		baseName: String,
		onProgress: suspend (Long, Long) -> Unit,
	): File {
		val text = fetchText(client, headers, url)
		val lines = text.lines().map { it.trim() }.filter { it.isNotEmpty() }
		if (lines.none { it.startsWith("#EXT-X-STREAM-INF") }) {
			return downloadMediaPlaylist(client, headers, url, text, dir, baseName, onProgress)
		}
		// A master playlist: take the best quality. Its audio may sit in a separate rendition.
		val variants = ArrayList<Variant>()
		val audio = LinkedHashMap<String, String>()
		var i = 0
		while (i < lines.size) {
			val line = lines[i]
			if (line.startsWith("#EXT-X-MEDIA:") && attribute(line, "TYPE") == "AUDIO") {
				val uri = attribute(line, "URI")
				val group = attribute(line, "GROUP-ID")
				if (uri != null && group != null) audio.putIfAbsent(group, resolve(url, uri))
			} else if (line.startsWith("#EXT-X-STREAM-INF:")) {
				val next = lines.getOrNull(i + 1)
				if (next != null && !next.startsWith("#")) {
					variants += Variant(
						url = resolve(url, next),
						bandwidth = attribute(line, "BANDWIDTH")?.toLongOrNull() ?: 0L,
						audioGroup = attribute(line, "AUDIO"),
					)
					i++
				}
			}
			i++
		}
		val best = variants.maxByOrNull { it.bandwidth } ?: throw IOException("The playlist has no video")
		val mediaText = fetchText(client, headers, best.url)
		val video = downloadMediaPlaylist(client, headers, best.url, mediaText, dir, baseName, onProgress)
		val audioUrl = best.audioGroup?.let { audio[it] }
		if (audioUrl != null && audioUrl != best.url) {
			// Joining audio and video needs a muxer, so the audio comes alongside as its own file
			runCatching {
				val audioText = fetchText(client, headers, audioUrl)
				downloadMediaPlaylist(client, headers, audioUrl, audioText, dir, "$baseName.audio", onProgress)
			}.onFailure { if (it is CancellationException) throw it }
		}
		return video
	}

	private suspend fun downloadMediaPlaylist(
		client: OkHttpClient,
		headers: Map<String, String>,
		playlistUrl: String,
		text: String,
		dir: File,
		baseName: String,
		onProgress: suspend (Long, Long) -> Unit,
	): File {
		var sequence = 0L
		var key: KeyInfo? = null
		var mapUrl: String? = null
		val segments = ArrayList<Segment>()
		for (raw in text.lines()) {
			val line = raw.trim()
			when {
				line.isEmpty() -> Unit
				line.startsWith("#EXT-X-MEDIA-SEQUENCE:") -> sequence = line.substringAfter(':').trim().toLongOrNull() ?: 0L
				line.startsWith("#EXT-X-KEY:") -> {
					key = when (attribute(line, "METHOD")) {
						null, "NONE" -> null
						"AES-128" -> KeyInfo(
							url = resolve(playlistUrl, attribute(line, "URI") ?: throw IOException("Encrypted stream without a key")),
							iv = attribute(line, "IV"),
						)
						else -> throw IOException("This stream is protected and cannot be downloaded")
					}
				}
				line.startsWith("#EXT-X-MAP:") -> mapUrl = attribute(line, "URI")?.let { resolve(playlistUrl, it) }
				line.startsWith("#") -> Unit
				else -> segments += Segment(resolve(playlistUrl, line), key, sequence + segments.size)
			}
		}
		if (segments.isEmpty()) throw IOException("The playlist has no segments")
		val ext = if (mapUrl != null) "mp4" else "ts"
		val target = File(dir, "$baseName.$ext")
		val part = File(dir, "$baseName.$ext.part")
		val keys = HashMap<String, ByteArray>()
		try {
			FileOutputStream(part).use { output ->
				mapUrl?.let { output.write(fetchBytes(client, headers, it)) }
				for ((index, segment) in segments.withIndex()) {
					currentCoroutineContext().ensureActive()
					var data = fetchBytes(client, headers, segment.url)
					val k = segment.key
					if (k != null) {
						val keyBytes = keys.getOrPut(k.url) { fetchBytes(client, headers, k.url) }
						data = decrypt(data, keyBytes, ivOf(k, segment.sequence))
					}
					output.write(data)
					onProgress(index + 1L, segments.size.toLong())
				}
			}
			if (target.exists()) target.delete()
			if (!part.renameTo(target)) throw IOException("Cannot save ${target.name}")
		} catch (e: Exception) {
			part.delete()
			throw e
		}
		return target
	}

	private fun ivOf(key: KeyInfo, sequence: Long): ByteArray {
		val hex = key.iv?.removePrefix("0x")?.removePrefix("0X")
		if (hex != null) {
			val padded = hex.padStart(32, '0').takeLast(32)
			return ByteArray(16) { padded.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
		}
		// With no IV given, the segment's sequence number stands in, as a big-endian 16 byte value
		val iv = ByteArray(16)
		var n = sequence
		for (b in 15 downTo 8) {
			iv[b] = (n and 0xFF).toByte()
			n = n shr 8
		}
		return iv
	}

	private fun decrypt(data: ByteArray, key: ByteArray, iv: ByteArray): ByteArray {
		val cipher = Cipher.getInstance("AES/CBC/PKCS5Padding")
		cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), IvParameterSpec(iv))
		return cipher.doFinal(data)
	}

	// ---- shared -------------------------------------------------------------------------------------------

	private fun request(url: String, headers: Map<String, String>): Request =
		Request.Builder().url(url).apply { headers.forEach { (name, value) -> header(name, value) } }.build()

	private suspend fun fetchText(client: OkHttpClient, headers: Map<String, String>, url: String): String =
		String(fetchBytes(client, headers, url), Charsets.UTF_8)

	/** A small resource (playlist, key, segment), tried a few times before giving up. */
	private suspend fun fetchBytes(client: OkHttpClient, headers: Map<String, String>, url: String): ByteArray {
		var failure: IOException? = null
		repeat(ATTEMPTS) {
			currentCoroutineContext().ensureActive()
			try {
				client.newCall(request(url, headers)).execute().use { response ->
					if (!response.isSuccessful) throw IOException("HTTP ${response.code}")
					return response.body.bytes()
				}
			} catch (e: IOException) {
				failure = e
			}
		}
		throw failure ?: IOException("Download failed")
	}

	private fun resolve(base: String, reference: String): String =
		base.toHttpUrl().resolve(reference)?.toString() ?: reference

	/** One attribute of a playlist tag line, quotes removed. */
	private fun attribute(line: String, name: String): String? {
		val match = Regex("[:,]" + Regex.escape(name) + "=(\"([^\"]*)\"|[^,]*)").find(line) ?: return null
		val quoted = match.groupValues[2]
		return if (match.groupValues[1].startsWith("\"")) quoted else match.groupValues[1]
	}

	private companion object {

		const val BUFFER_SIZE = 64 * 1024
		const val ATTEMPTS = 3
		val VIDEO_EXTENSIONS = setOf("mp4", "mkv", "webm", "avi", "mov", "m4v")
		val SUBTITLE_EXTENSIONS = setOf("vtt", "srt", "ass", "ssa")
	}
}

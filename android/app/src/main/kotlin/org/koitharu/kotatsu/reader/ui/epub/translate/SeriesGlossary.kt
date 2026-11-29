package org.koitharu.kotatsu.reader.ui.epub.translate

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * One series' term glossary, in the portable form shared by Yugen (Android), Yomi (Windows) and Shinkai (iOS).
 * The wire format is specified in `docs/GLOSSARY.md`; it is stored as a single JSON string, so every device's
 * copy of a series is one sync record and the newest edit wins.
 */
@Serializable
data class SeriesGlossary(
	@SerialName("schema") val schema: Int = SCHEMA,
	/** The series' id: the same `manga_id` that history and bookmarks use in a sync replica. */
	@SerialName("series") val series: String,
	@SerialName("title") val title: String? = null,
	/** Keep honorifics after glossary names ("Tanaka" + "-san") instead of letting the engine drop or localise them. */
	@SerialName("retain_honorifics") val retainHonorifics: Boolean = false,
	@SerialName("entries") val entries: List<GlossaryEntry> = emptyList(),
	@SerialName("updated_at") val updatedAt: Long = 0L,
) {

	val isEmpty: Boolean get() = entries.isEmpty() && !retainHonorifics

	fun toJson(): String = JSON.encodeToString(serializer(), copy(entries = entries.sortedBy { it.source }))

	companion object {

		const val SCHEMA = 1

		private val JSON = Json {
			encodeDefaults = true
			ignoreUnknownKeys = true // a newer device may add fields; keep reading what we know
		}

		fun fromJson(json: String): SeriesGlossary? = runCatching {
			JSON.decodeFromString(serializer(), json)
		}.getOrNull()?.takeIf { it.schema >= 1 && it.series.isNotBlank() }
	}
}

/**
 * Always rendered the same way: [source] as it appears in the original text, [target] as it must read in the
 * translation. [kind] is [NAME], [TERM] or [HONORIFIC] (a suffix like -san, used after a [NAME] when the series
 * retains honorifics; with none listed a default set for Japanese and Korean applies).
 */
@Serializable
data class GlossaryEntry(
	@SerialName("source") val source: String,
	@SerialName("target") val target: String,
	@SerialName("kind") val kind: String = TERM,
) {

	companion object {

		const val NAME = "name"
		const val TERM = "term"
		const val HONORIFIC = "honorific"
	}
}

/** The glossary as one line per entry for the editor: `source => target`, with `| name` or `| honorific` added. */
object GlossaryText {

	fun format(entries: List<GlossaryEntry>): String = entries.joinToString("\n") { e ->
		val suffix = if (e.kind == GlossaryEntry.TERM) "" else " | ${e.kind}"
		"${e.source} => ${e.target}$suffix"
	}

	fun parse(text: String): List<GlossaryEntry> = text.lineSequence().mapNotNull { raw ->
		val line = raw.trim()
		val arrow = line.indexOf("=>")
		if (line.isEmpty() || arrow <= 0) return@mapNotNull null
		val source = line.substring(0, arrow).trim()
		var target = line.substring(arrow + 2).trim()
		var kind = GlossaryEntry.TERM
		val bar = target.lastIndexOf('|')
		if (bar >= 0) {
			val tag = target.substring(bar + 1).trim().lowercase()
			if (tag == GlossaryEntry.NAME || tag == GlossaryEntry.HONORIFIC) {
				kind = tag
				target = target.substring(0, bar).trim()
			}
		}
		if (source.isEmpty() || target.isEmpty()) null else GlossaryEntry(source, target, kind)
	}.distinctBy { it.source }.toList()
}

package org.koitharu.kotatsu.reader.ui.epub.translate

import android.content.Context
import androidx.core.content.edit
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Per-series glossaries. They live in their own SharedPreferences file, one key per series holding the portable JSON
 * ([SeriesGlossary]), and that file is one of the files cloud sync tracks (see `SyncPrefs`), so a glossary written
 * here shows up on the other devices next to reading progress and the newest edit wins per series.
 */
@Singleton
class GlossaryStore @Inject constructor(
	@ApplicationContext context: Context,
) {

	private val prefs = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

	fun get(seriesId: Long): SeriesGlossary? = prefs.getString(keyOf(seriesId), null)?.let(SeriesGlossary::fromJson)

	fun save(glossary: SeriesGlossary) {
		if (glossary.entries.isEmpty() && !glossary.retainHonorifics) {
			prefs.edit { remove(KEY_PREFIX + glossary.series) }
		} else {
			prefs.edit { putString(KEY_PREFIX + glossary.series, glossary.copy(updatedAt = System.currentTimeMillis()).toJson()) }
		}
	}

	/** Changes whenever any glossary of the series does, so cached translations of the old wording are not reused. */
	fun signature(seriesId: Long): String = prefs.getString(keyOf(seriesId), null).orEmpty()

	private fun keyOf(seriesId: Long) = KEY_PREFIX + seriesId

	companion object {

		/** The preferences file's name, and its name on the wire in a sync replica. */
		const val FILE = "deepsync_glossary"
		const val KEY_PREFIX = "series:"
	}
}

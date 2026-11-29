package org.koitharu.kotatsu.image.ui

import android.util.LruCache
import java.util.concurrent.CopyOnWriteArraySet

/**
 * Remembers which cover images turned out to be landscape. A cover's shape is only known once its image has loaded,
 * but the grid has to decide how many columns an item spans before that, so lists ask this cache and get told when
 * something new was learned. Memory only: it fills again as covers load.
 */
object CoverShapeCache {

	fun interface Listener {

		fun onCoverShapeChanged()
	}

	private val shapes = LruCache<String, Boolean>(MAX_ENTRIES)
	private val listeners = CopyOnWriteArraySet<Listener>()

	fun isLandscape(coverUrl: String?): Boolean = coverUrl != null && shapes.get(coverUrl) == true

	/** Every cover known to be landscape right now, as a copy that will not change under the caller. */
	fun landscapeUrls(): Set<String> =
		shapes.snapshot().entries.filter { it.value }.mapTo(HashSet()) { it.key }

	/** Notes the shape of a loaded cover, and tells the lists only if that changes how the cover is laid out. */
	fun record(coverUrl: String?, isLandscape: Boolean) {
		if (coverUrl == null) return
		val previous = shapes.get(coverUrl) == true
		shapes.put(coverUrl, isLandscape)
		if (previous != isLandscape) {
			listeners.forEach { it.onCoverShapeChanged() }
		}
	}

	fun addListener(listener: Listener) {
		listeners.add(listener)
	}

	fun removeListener(listener: Listener) {
		listeners.remove(listener)
	}

	private const val MAX_ENTRIES = 4096
}

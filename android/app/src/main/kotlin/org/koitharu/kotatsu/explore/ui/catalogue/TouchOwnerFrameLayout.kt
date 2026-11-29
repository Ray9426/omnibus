package org.koitharu.kotatsu.explore.ui.catalogue

import android.content.Context
import android.util.AttributeSet
import android.view.MotionEvent
import android.widget.FrameLayout

/**
 * Hosts the Catalogue inside Explore's NestedScrollView. The moment a finger goes down here it asks every
 * ancestor to stop intercepting, so vertical drags reach the feed instead of the outer scroller (and
 * pull-to-refresh) stealing them.
 */
class TouchOwnerFrameLayout @JvmOverloads constructor(
	context: Context,
	attrs: AttributeSet? = null,
) : FrameLayout(context, attrs) {

	override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
		if (ev.actionMasked == MotionEvent.ACTION_DOWN) parent?.requestDisallowInterceptTouchEvent(true)
		return super.dispatchTouchEvent(ev)
	}
}

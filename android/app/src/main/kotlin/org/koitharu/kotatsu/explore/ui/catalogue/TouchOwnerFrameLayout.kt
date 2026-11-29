package org.koitharu.kotatsu.explore.ui.catalogue

import android.content.Context
import android.util.AttributeSet
import android.view.MotionEvent
import android.view.View
import android.widget.FrameLayout
import androidx.core.view.NestedScrollingParent3
import androidx.core.view.NestedScrollingParentHelper
import androidx.core.view.ViewCompat

/**
 * Hosts the Catalogue inside Explore's NestedScrollView. Two things would otherwise move the page (or the
 * top bar) instead of the feed:
 *  - the outer scroller / pull-to-refresh intercepting the drag: stopped by asking every ancestor not to
 *    intercept the moment a finger goes down here;
 *  - the feed's scroll being passed up as a nested scroll (to the NestedScrollView, then the app bar): this
 *    view is the feed's nested-scroll parent and keeps all of it, so nothing reaches the ancestors.
 */
class TouchOwnerFrameLayout @JvmOverloads constructor(
	context: Context,
	attrs: AttributeSet? = null,
) : FrameLayout(context, attrs), NestedScrollingParent3 {

	private val parentHelper = NestedScrollingParentHelper(this)

	override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
		if (ev.actionMasked == MotionEvent.ACTION_DOWN) parent?.requestDisallowInterceptTouchEvent(true)
		return super.dispatchTouchEvent(ev)
	}

	override fun onStartNestedScroll(child: View, target: View, axes: Int, type: Int): Boolean =
		axes and ViewCompat.SCROLL_AXIS_VERTICAL != 0

	override fun onNestedScrollAccepted(child: View, target: View, axes: Int, type: Int) {
		parentHelper.onNestedScrollAccepted(child, target, axes, type)
	}

	override fun onStopNestedScroll(target: View, type: Int) {
		parentHelper.onStopNestedScroll(target, type)
	}

	override fun onNestedPreScroll(target: View, dx: Int, dy: Int, consumed: IntArray, type: Int) = Unit

	override fun onNestedScroll(
		target: View, dxConsumed: Int, dyConsumed: Int, dxUnconsumed: Int, dyUnconsumed: Int, type: Int,
	) = Unit

	override fun onNestedScroll(
		target: View, dxConsumed: Int, dyConsumed: Int, dxUnconsumed: Int, dyUnconsumed: Int,
		type: Int, consumed: IntArray,
	) {
		// Whatever the feed could not scroll (its top or bottom edge) is swallowed here, not handed upwards
		consumed[0] += dxUnconsumed
		consumed[1] += dyUnconsumed
	}

	override fun onNestedPreFling(target: View, velocityX: Float, velocityY: Float): Boolean = false

	override fun onNestedFling(target: View, velocityX: Float, velocityY: Float, consumed: Boolean): Boolean = true

	override fun getNestedScrollAxes(): Int = parentHelper.nestedScrollAxes
}

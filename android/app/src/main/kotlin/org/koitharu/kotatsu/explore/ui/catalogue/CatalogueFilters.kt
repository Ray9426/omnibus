package org.koitharu.kotatsu.explore.ui.catalogue

import androidx.compose.runtime.Composable
import org.koitharu.kotatsu.explore.ui.meta.FiltersSheet
import org.koitharu.kotatsu.home.ui.model.HomeMetadata
import org.koitharu.kotatsu.home.ui.model.HomeMode
import org.koitharu.kotatsu.metadata.DiscoverFilters
import org.koitharu.kotatsu.metadata.DiscoverSort

/**
 * What the Catalogue feed lists, in the same terms as Discover's filters. [sort] defaults to Trending, which
 * for the sources here means their latest updates. The sources get what they can filter on server-side and
 * the rest is applied to what comes back (see the view model).
 */
data class CatalogueFilters(
	val sort: DiscoverSort = DiscoverSort.TRENDING,
	val include: Set<String> = emptySet(),
	val exclude: Set<String> = emptySet(),
	/** An AniList-style status key: RELEASING, FINISHED, NOT_YET_RELEASED, HIATUS or CANCELLED. */
	val status: String? = null,
	/** A [org.koitharu.kotatsu.metadata.DiscoverFormats] key. */
	val format: String? = null,
	val year: Int? = null,
) {

	/** Anything that narrows what is listed, as opposed to how it is ordered. */
	val hasCriteria: Boolean
		get() = include.isNotEmpty() || exclude.isNotEmpty() || status != null || format != null || year != null

	val isActive: Boolean get() = sort != DiscoverSort.TRENDING || hasCriteria

	fun toDiscover() = DiscoverFilters(
		include = include,
		exclude = exclude,
		sort = sort,
		status = status,
		format = format,
		year = year,
	)

	companion object {

		fun from(filters: DiscoverFilters) = CatalogueFilters(
			sort = filters.sort,
			include = filters.include,
			exclude = filters.exclude,
			status = filters.status,
			format = filters.format,
			year = filters.year,
		)
	}
}

/** Discover's own filter sheet, so the two tabs filter the same way. */
@Composable
fun CatalogueFiltersSheet(
	mode: HomeMode,
	tvMovies: Boolean,
	current: CatalogueFilters,
	adultAllowed: Boolean,
	onApply: (CatalogueFilters) -> Unit,
	onDismiss: () -> Unit,
) {
	FiltersSheet(
		mode = mode,
		tvMovies = tvMovies,
		// ANILIST so the Status section is offered; the "applied to each page" note is for the other providers
		provider = HomeMetadata.ANILIST,
		current = current.toDiscover(),
		adultAllowed = adultAllowed,
		onApply = { onApply(CatalogueFilters.from(it)) },
		onDismiss = onDismiss,
		resetSort = DiscoverSort.TRENDING,
		showSeason = false,
	)
}

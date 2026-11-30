package org.koitharu.kotatsu.explore.ui

import android.content.DialogInterface
import android.os.Bundle
import android.view.LayoutInflater
import android.view.Menu
import android.view.MenuInflater
import android.view.MenuItem
import android.view.View
import android.view.ViewGroup
import androidx.appcompat.view.ActionMode
import androidx.core.graphics.Insets
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updateLayoutParams
import androidx.fragment.app.viewModels
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.badge.BadgeDrawable
import dagger.hilt.android.AndroidEntryPoint
import org.koitharu.kotatsu.R
import com.google.android.material.snackbar.Snackbar
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.ViewCompositionStrategy
import androidx.core.view.isVisible
import coil3.ImageLoader
import javax.inject.Inject
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import org.koitharu.kotatsu.explore.ui.meta.ExploreHeader
import org.koitharu.kotatsu.explore.ui.meta.ExploreHeaderActions
import org.koitharu.kotatsu.explore.ui.meta.ExploreMetaActions
import org.koitharu.kotatsu.explore.ui.meta.ExploreSourceEntry
import org.koitharu.kotatsu.explore.ui.meta.ExploreMetadataScreen
import org.koitharu.kotatsu.explore.ui.meta.ExploreMetadataViewModel
import org.koitharu.kotatsu.explore.ui.meta.MetaTarget
import org.koitharu.kotatsu.metadata.SourceChooserActivity
import org.koitharu.kotatsu.settings.compose.DropSauceTheme
import org.koitharu.kotatsu.core.exceptions.resolve.SnackbarErrorObserver
import org.koitharu.kotatsu.core.model.LocalMangaSource
import org.koitharu.kotatsu.core.model.getTitle
import org.koitharu.kotatsu.core.model.homeUrl
import org.koitharu.kotatsu.core.nav.router
import org.koitharu.kotatsu.core.ui.BaseFragment
import org.koitharu.kotatsu.core.ui.dialog.BigButtonsAlertDialog
import org.koitharu.kotatsu.core.ui.dialog.showMultiChoiceDialog
import org.koitharu.kotatsu.core.ui.list.ListSelectionController
import org.koitharu.kotatsu.core.ui.list.OnListItemClickListener
import org.koitharu.kotatsu.core.ui.util.ActionModeListener
import org.koitharu.kotatsu.core.ui.util.ReversibleActionObserver
import org.koitharu.kotatsu.core.ui.util.SpanSizeResolver
import org.koitharu.kotatsu.core.util.ext.addMenuProvider
import org.koitharu.kotatsu.core.util.ext.consumeAllSystemBarsInsets
import org.koitharu.kotatsu.core.util.ext.findAppCompatDelegate
import org.koitharu.kotatsu.core.util.ext.observe
import org.koitharu.kotatsu.core.util.ext.observeEvent
import org.koitharu.kotatsu.core.util.ext.recyclerView
import org.koitharu.kotatsu.core.util.ext.setTabsEnabled
import org.koitharu.kotatsu.core.util.ext.systemBarsInsets
import org.koitharu.kotatsu.databinding.FragmentExploreBinding
import org.koitharu.kotatsu.explore.ui.adapter.ExploreAdapter
import org.koitharu.kotatsu.explore.ui.adapter.ExploreListEventListener
import org.koitharu.kotatsu.explore.ui.model.MangaSourceItem
import org.koitharu.kotatsu.list.ui.adapter.TypedListSpacingDecoration
import org.koitharu.kotatsu.list.ui.adapter.bindBadge
import org.koitharu.kotatsu.list.ui.model.ListHeader
import org.koitharu.kotatsu.parsers.model.Manga

@AndroidEntryPoint
class ExploreFragment :
	BaseFragment<FragmentExploreBinding>(),
	ActionModeListener,
	ExploreListEventListener,
	OnListItemClickListener<MangaSourceItem>, ListSelectionController.Callback {

	private val viewModel by viewModels<ExploreViewModel>()
	private val metaViewModel by viewModels<ExploreMetadataViewModel>()
	private val catalogueViewModel by viewModels<org.koitharu.kotatsu.explore.ui.catalogue.CatalogueViewModel>()

	@Inject
	lateinit var coil: ImageLoader
	private var sourceSelectionController: ListSelectionController? = null
	private var manageBadge: BadgeDrawable? = null

	/** Page lists, indexed by page position. Both are created up-front by the pager. */
	private val pages = arrayOfNulls<RecyclerView>(2)
	private val pageAdapters = arrayOfNulls<ExploreAdapter>(1)
	private var barsInsets: Insets = Insets.NONE
	private var isMeasuringPages = false

	override fun onCreateViewBinding(inflater: LayoutInflater, container: ViewGroup?): FragmentExploreBinding {
		return FragmentExploreBinding.inflate(inflater, container, false)
	}

	override fun onViewBindingCreated(binding: FragmentExploreBinding, savedInstanceState: Bundle?) {
		super.onViewBindingCreated(binding, savedInstanceState)
		sourceSelectionController = ListSelectionController(
			appCompatDelegate = checkNotNull(findAppCompatDelegate()),
			decoration = SourceSelectionDecoration(binding.root.context),
			registryOwner = this,
			callback = this,
		)
		val header = binding.header
		val headerAdapter = ExploreAdapter(
			this,
			this,
			mangaClickListener = { manga, _ -> router.openDetails(manga) },
			onTipClose = { viewModel.dismissLanguageTip() },
		)
		with(header.recyclerViewHeader) {
			adapter = headerAdapter
			layoutManager = LinearLayoutManager(context)
			addItemDecoration(TypedListSpacingDecoration(context, false))
		}
		header.buttonManage.setOnClickListener {
			router.openSourcesCatalog(kind = catalogKindForMode())
		}

		binding.pager.adapter = ExploreSourcesPagerAdapter(::onPageCreated)
		binding.pager.offscreenPageLimit = 1
		// The pager's internal list opens a *horizontal* nested scroll on every touch-down. The app bar
		// declines it, and CoordinatorLayout keeps one accept-flag per child per gesture — so that "no"
		// overwrites the "yes" the NestedScrollView just got, and the search bar sits still for the whole
		// gesture. The pager has no use for nested scrolling, so switch it off.
		binding.pager.recyclerView?.isNestedScrollingEnabled = false
		// A zero-height pager lays out no pages at all, so nothing would ever be measured. Start at one
		// screen and let updatePagerHeight replace it with the real content height.
		binding.pager.updateLayoutParams { height = resources.displayMetrics.heightPixels }
		// Anime / Manga / Novel is chosen globally from the nav bar's mode button, so Explore has a
		// single page and no kind tabs.
		header.tabsKind.visibility = View.GONE
		// ...but the rail next to "Extensions" names the mode being shown
		viewModel.modeAndKindFlow.observe(viewLifecycleOwner) { (mode, kind) ->
			header.textKind.setText(
				when (mode) {
					// Streaming names the half it is showing: Anime or TV & Movies
					org.koitharu.kotatsu.home.ui.model.HomeMode.ANIME -> kind.titleRes
					org.koitharu.kotatsu.home.ui.model.HomeMode.NOVEL -> R.string.ds_mode_novel
					org.koitharu.kotatsu.home.ui.model.HomeMode.MANGA -> R.string.ds_mode_manga
				},
			)
		}
		setupMetadataTab(binding)
		actionModeDelegate.addListener(this)
		addMenuProvider(ExploreMenuProvider(router, ::showLanguageFilterDialog))
		viewModel.headerContent.observe(viewLifecycleOwner, headerAdapter)
		viewModel.hasExtensionUpdates.observe(viewLifecycleOwner) { hasUpdates ->
			manageBadge = header.buttonManage.bindBadge(manageBadge, if (hasUpdates) "" else null)
		}
		viewModel.onError.observeEvent(viewLifecycleOwner, SnackbarErrorObserver(binding.pager, this))
		viewModel.onOpenManga.observeEvent(viewLifecycleOwner, ::onOpenManga)
		viewModel.onActionDone.observeEvent(viewLifecycleOwner, ReversibleActionObserver(binding.pager))
		viewModel.isGrid.observe(viewLifecycleOwner) { isGrid ->
			pages.forEach { it?.applyLayoutManager(isGrid) }
		}
		viewModel.gridColumns.observe(viewLifecycleOwner) { columns ->
			pages.forEach { (it?.layoutManager as? GridLayoutManager)?.spanCount = columns.coerceIn(3, 5) }
		}
		viewModel.onShowSuggestionsTip.observeEvent(viewLifecycleOwner) {
			showSuggestionsTip()
		}
		// Pull-to-refresh works on both halves: Sources regenerates its suggestions, Discover reloads the feed
		binding.swipeRefreshLayout.setOnRefreshListener {
			if (metaViewModel.selectedTab.value == 2) {
				binding.swipeRefreshLayout.isRefreshing = false
			} else if (metaViewModel.selectedTab.value == 1) {
				if (metaViewModel.state.value.isAvailable) metaViewModel.refresh() else binding.swipeRefreshLayout.isRefreshing = false
			} else {
				viewModel.refresh()
			}
		}
		viewModel.isLoading.observe(viewLifecycleOwner) { isLoading ->
			if (metaViewModel.selectedTab.value == 0) binding.swipeRefreshLayout.isRefreshing = isLoading
		}
		metaViewModel.isRefreshing.observe(viewLifecycleOwner) { isRefreshing ->
			if (metaViewModel.selectedTab.value == 1) binding.swipeRefreshLayout.isRefreshing = isRefreshing
		}
	}

	private fun onPageCreated(recyclerView: RecyclerView, position: Int) {
		val adapter = ExploreAdapter(
			this,
			this,
			mangaClickListener = { manga, _ -> router.openDetails(manga) },
			onTipClose = { viewModel.dismissLanguageTip() },
		)
		with(recyclerView) {
			this.adapter = adapter
			SpanSizeResolver(this, resources.getDimensionPixelSize(R.dimen.explore_grid_width)).attach()
			addItemDecoration(TypedListSpacingDecoration(context, false))
			checkNotNull(sourceSelectionController).attachToRecyclerView(this)
			applyLayoutManager(viewModel.isGrid.value)
			// The empty state sizes itself one layout pass late (it centers on the display), so the height
			// measured right after emit() can be stale. Re-measuring on every page layout is a no-op unless
			// the height really changed.
			addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
				if (!isMeasuringPages) post(::updatePagerHeight)
			}
		}
		pages[position] = recyclerView
		pageAdapters[position] = adapter
		viewModel.visibleSources.observe(viewLifecycleOwner) { list ->
			adapter.emit(list)
			recyclerView.post(::updatePagerHeight)
		}
	}

	private fun RecyclerView.applyLayoutManager(isGrid: Boolean) {
		val adapter = adapter as? ExploreAdapter ?: return
		layoutManager = if (isGrid) {
			GridLayoutManager(context, viewModel.gridColumns.value.coerceIn(3, 5)).also { lm ->
				lm.spanSizeLookup = ExploreGridSpanSizeLookup(adapter, lm)
			}
		} else {
			LinearLayoutManager(context)
		}
	}

	// ---- Explore: Sources / Explore: Metadata ----------------------------------------------------

	private fun setupMetadataTab(binding: FragmentExploreBinding) {
		binding.metadataCompose.setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnViewTreeLifecycleDestroyed)
		binding.exploreHeader.setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnViewTreeLifecycleDestroyed)
		val actions = ExploreMetaActions(
			onSearch = metaViewModel::search,
			onFilters = metaViewModel::setFilters,
			onClearFilters = metaViewModel::clearFilters,
			onOpen = metaViewModel::open,
			onNextResults = metaViewModel::nextResultsPage,
			onPreviousResults = metaViewModel::previousResultsPage,
			onNextForYou = metaViewModel::nextForYouPage,
			onPreviousForYou = metaViewModel::previousForYouPage,
			onReshuffleSamples = metaViewModel::reshuffleSamples,
			onTrailer = { url -> startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) },
			onOpenStats = { router.openStatistic(viewModel.currentMode, viewModel.currentKind) },
			onOpenMetadataSettings = { router.openHomeLayoutSettings() },
		)
		binding.metadataCompose.setContent {
			DropSauceTheme {
				val state by metaViewModel.state.collectAsState()
				ExploreMetadataScreen(state = state, imageLoader = coil, actions = actions)
			}
		}
		val context = binding.root.context
		val sourceEntries = viewModel.visibleSources.map { list ->
			list.filterIsInstance<MangaSourceItem>().map { ExploreSourceEntry(it.source, it.source.getTitle(context)) }
		}
		val headerActions = ExploreHeaderActions(
			onSelectTab = { selectExploreTab(binding, it) },
			onSelectFeed = { feed ->
				selectExploreTab(binding, 1)
				metaViewModel.selectFeed(feed)
			},
			onOpenSource = { entry -> router.openList(entry.source, null, null) },
			onFilters = { filters ->
				selectExploreTab(binding, 1)
				metaViewModel.setFilters(filters)
			},
			onOpenSettings = { router.openSettings() },
			onSearch = { (activity as? org.koitharu.kotatsu.main.ui.MainActivity)?.openSearch() },
			onLanguageFilter = ::showLanguageFilterDialog,
			onOpenExtensionSettings = { router.openExtensionsSettings() },
			onDiscoverDefault = metaViewModel::setDiscoverDefault,
			onCatalogueDefault = metaViewModel::setCatalogueDefault,
			onCatalogueSources = metaViewModel::setCatalogueSources,
			onCatalogueFilters = catalogueViewModel::setFilters,
			onCatalogueRefresh = catalogueViewModel::refresh,
			onCatalogueAutoplay = metaViewModel::setCatalogueAutoplay,
			onSetListView = metaViewModel::setListView,
			onAutoUpdateExtensions = metaViewModel::setAutoUpdateExtensions,
			onHideAdult = metaViewModel::setHideAdult,
			onMetadataFromTracker = metaViewModel::setMetadataFromTracker,
			onProvider = metaViewModel::setProvider,
		)
		binding.exploreHeader.setContent {
			DropSauceTheme {
				val state by metaViewModel.state.collectAsState()
				val tab by metaViewModel.selectedTab.collectAsState()
				val prefs by metaViewModel.quickPrefs.collectAsState()
				val sources by sourceEntries.collectAsState(initial = emptyList())
				val catalogueFilters by catalogueViewModel.filters.collectAsState()
				ExploreHeader(
					state = state, tab = tab, sources = sources, prefs = prefs,
					catalogueFilters = catalogueFilters, actions = headerActions,
				)
			}
		}
		setupCatalogueTab(binding)
		showExploreTab(binding, metaViewModel.selectedTab.value)
		metaViewModel.onOpen.observeEvent(viewLifecycleOwner, ::onOpenMetadataTarget)
		// Next / Previous page keeps the old posters dimmed under a spinner while the new page loads. Jump back to
		// the top once it has arrived (not when the button is tapped) so the new page is seen from its first row.
		// Instant, not smooth: the list changes height as the posters swap, which a smooth scroll would fight.
		var shownResultsPage = 1
		var shownForYouPage = 1
		metaViewModel.state
			.map { Triple(it.results.isLoading || it.forYou.isLoading, it.results.page, it.forYou.page) }
			.distinctUntilChanged()
			.observe(viewLifecycleOwner) { (loading, resultsPage, forYouPage) ->
				if (loading) return@observe
				if (resultsPage != shownResultsPage || forYouPage != shownForYouPage) {
					viewBinding?.scrollView?.scrollTo(0, 0)
				}
				shownResultsPage = resultsPage
				shownForYouPage = forYouPage
			}
		// The content mode (or the Anime / TV & Movies half of Streaming) can change from the nav bar while this tab
		// is open; both reset the filters and reload, so nothing of the old mode lingers until a manual refresh.
		viewModel.modeAndKindFlow.observe(viewLifecycleOwner) {
			applyTabDefaultOrSync()
		}
	}

	/** Re-applies "Open on Discover" if the mode or the setting changed, otherwise just refreshes Discover when shown. */
	private fun applyTabDefaultOrSync() {
		val binding = viewBinding
		if (binding != null && metaViewModel.applyTabDefaultIfChanged()) {
			showExploreTab(binding, metaViewModel.selectedTab.value)
		} else if (metaViewModel.selectedTab.value == 1) {
			metaViewModel.sync()
		}
	}

	private fun selectExploreTab(binding: FragmentExploreBinding, index: Int) {
		if (metaViewModel.selectedTab.value != index) showExploreTab(binding, index)
	}

	private fun showExploreTab(binding: FragmentExploreBinding, index: Int) {
		metaViewModel.selectedTab.value = index
		val isMetadata = index == 1
		val isCatalogue = index == 2
		binding.header.root.isVisible = index == 0
		binding.pager.isVisible = index == 0
		binding.metadataCompose.isVisible = isMetadata
		binding.catalogueHost.isVisible = isCatalogue
		updateCatalogueActive()
		binding.swipeRefreshLayout.isRefreshing = false
		// The Catalogue scrolls by itself, so pulling down must not start a refresh over it
		binding.swipeRefreshLayout.isEnabled = !isCatalogue
		if (isCatalogue) {
			binding.scrollView.scrollTo(0, 0)
			sizeCatalogue(binding)
		} else if (isMetadata) {
			metaViewModel.sync()
		} else {
			binding.pager.post(::updatePagerHeight)
		}
	}

	// ---- Explore: Catalogue ----------------------------------------------------------------------------------

	private fun setupCatalogueTab(binding: FragmentExploreBinding) {
		binding.catalogueCompose.setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnViewTreeLifecycleDestroyed)
		val context = binding.root.context
		val actions = org.koitharu.kotatsu.explore.ui.catalogue.CatalogueActions(
			onVisible = catalogueViewModel::ensureDetails,
			onPlayEpisode = { card ->
				org.koitharu.kotatsu.anime.player.AnimePlayerLauncher.openEpisode(
					requireContext(), card.manga, card.episode?.id ?: -1L,
				)
			},
			onOpenDetails = { card -> router.openDetails(card.manga) },
			onRead = { card -> router.openReader(card.manga) },
			// Listen reads the card's chapter aloud right here, with the app's reader voice settings
			onListen = { card -> catalogueViewModel.listen(card) },
		)
		binding.catalogueCompose.setContent {
			DropSauceTheme {
				val state by catalogueViewModel.state.collectAsState()
				val prefs by metaViewModel.quickPrefs.collectAsState()
				val active by catalogueViewModel.isActive.collectAsState()
				org.koitharu.kotatsu.explore.ui.catalogue.CatalogueScreen(
					state = state,
					imageLoader = coil,
					autoplay = prefs.catalogueAutoplay,
					active = active,
					resolvePreview = catalogueViewModel::resolvePreview,
					actions = actions,
				)
			}
		}
		// Feed the Catalogue the same extension list the Sources tab shows, so mode and TV & Movies agree
		val chosenSources = metaViewModel.quickPrefs.map { it.catalogueSources }.distinctUntilChanged()
		kotlinx.coroutines.flow.combine(viewModel.visibleSources, viewModel.modeAndKindFlow, chosenSources) { list, modeKind, chosen ->
			listOf(list, modeKind.first, modeKind.second, chosen)
		}.observe(viewLifecycleOwner) { args ->
			val list = args[0] as List<*>
			val mode = args[1] as org.koitharu.kotatsu.home.ui.model.HomeMode
			val kind = args[2] as org.koitharu.kotatsu.home.ui.model.StreamingKind
			@Suppress("UNCHECKED_CAST")
			val chosen = args[3] as Set<String>
			val all = list.filterIsInstance<MangaSourceItem>().map { it.source.mangaSource to it.source.getTitle(context) }
			// Your picks when any of them are installed in this mode, otherwise the first few sources
			val picked = all.filter { it.first.name in chosen }
			val entries = if (picked.isNotEmpty()) picked else all.take(4)
			catalogueViewModel.setSources(
				mode, kind == org.koitharu.kotatsu.home.ui.model.StreamingKind.TV_MOVIES && mode == org.koitharu.kotatsu.home.ui.model.HomeMode.ANIME, entries,
			)
		}
		// Keep the Catalogue exactly one screen tall (below the header) whenever the layout changes
		// (Vertical drags are protected from the outer scroller by TouchOwnerFrameLayout, the Catalogue's host.)
		binding.exploreHeader.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
			if (metaViewModel.selectedTab.value == 2) sizeCatalogue(binding)
		}
		binding.scrollView.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
			if (metaViewModel.selectedTab.value == 2) sizeCatalogue(binding)
		}
	}

	/** The Catalogue fills what is left of the screen under the Explore header; it scrolls by itself. */
	/** Previews (and their sound) run only while the Catalogue tab is showing and this screen is in front. */
	private fun updateCatalogueActive() {
		catalogueViewModel.isActive.value = metaViewModel.selectedTab.value == 2 && !isHidden && isResumed
	}

	override fun onPause() {
		// Opening the player (or leaving the app) must silence the preview at once
		catalogueViewModel.isActive.value = false
		super.onPause()
	}

	private fun sizeCatalogue(binding: FragmentExploreBinding) {
		// The scroller's content is padded by the system bars (see onApplyWindowInsets). That space is not the
		// feed's: counting it made the Catalogue taller than the screen, so its cover sat low and its buttons
		// fell off the bottom.
		val content = binding.layoutContent
		var available = binding.scrollView.height - content.paddingTop - content.paddingBottom -
			binding.exploreHeader.height
		// The floating navigation bar is drawn over the bottom of the window; end the feed above it
		val nav = activity?.findViewById<View>(R.id.bottomNav)
		if (nav != null && nav.isShown && nav.height > 0) {
			val navAt = IntArray(2)
			val headerAt = IntArray(2)
			nav.getLocationOnScreen(navAt)
			binding.exploreHeader.getLocationOnScreen(headerAt)
			val aboveNav = navAt[1] - (headerAt[1] + binding.exploreHeader.height)
			if (aboveNav > 0) available = minOf(available, aboveNav)
		}
		if (available > 0 && binding.catalogueHost.layoutParams.height != available) {
			binding.catalogueHost.updateLayoutParams { height = available }
		}
	}

	private fun onOpenMetadataTarget(target: MetaTarget) {
		when (target) {
			is MetaTarget.Details -> router.openMetaDetails(target.ref, target.title, target.cover, target.banner)
			is MetaTarget.Library -> router.openDetails(target.manga)
			is MetaTarget.ChooseSource -> startActivity(
				SourceChooserActivity.intent(requireContext(), target.query, target.mode, target.key),
			)
		}
	}

	override fun onStart() {
		super.onStart()
		if (!isHidden) syncMainAppBar()
	}

	/** Switching tabs hides this fragment without stopping it, so the bar comes back (or goes) here. */
	override fun onHiddenChanged(hidden: Boolean) {
		super.onHiddenChanged(hidden)
		updateCatalogueActive()
		syncMainAppBar()
		// Settings may have been changed while another tab was showing
		if (!hidden) applyTabDefaultOrSync()
	}

	override fun onStop() {
		// Settings / Updates open on top while Explore is still current: give the bar back so it does not flash later
		(activity as? org.koitharu.kotatsu.main.ui.MainActivity)?.syncAppBarVisibility(forceShow = true)
		super.onStop()
	}

	/** Explore draws its own header (like Home), so the activity's top bar steps aside while it is shown. */
	private fun syncMainAppBar() {
		(activity as? org.koitharu.kotatsu.main.ui.MainActivity)?.syncAppBarVisibility()
	}

	override fun onResume() {
		super.onResume()
		updateCatalogueActive()
		if (!isHidden) syncMainAppBar()
		// The metadata provider and "Open on Discover" are chosen in Settings; re-read them when coming back from there.
		applyTabDefaultOrSync()
	}

	override fun onApplyWindowInsets(v: View, insets: WindowInsetsCompat): WindowInsetsCompat {
		barsInsets = insets.systemBarsInsets
		val basePadding = v.resources.getDimensionPixelOffset(R.dimen.list_spacing_normal)
		viewBinding?.layoutContent?.setPadding(
			/* left = */ barsInsets.left + basePadding,
			// The app bar that used to carry the status bar inset is collapsed on this tab, so the inset is ours
			/* top = */ barsInsets.top,
			/* right = */ barsInsets.right + basePadding,
			/* bottom = */ barsInsets.bottom + basePadding,
		)
		return insets.consumeAllSystemBarsInsets()
	}

	/**
	 * ViewPager2 cannot wrap its content, so the pager is given the height of the taller page. Both pages
	 * then keep that height, which is what makes switching tabs a no-op for the scroll position: the
	 * shorter list just ends in empty space. Measured with an unspecified height so the value is the real
	 * content height rather than an estimate.
	 */
	private fun updatePagerHeight() {
		val binding = viewBinding ?: return
		val width = binding.pager.width
		if (width == 0) {
			binding.pager.post(::updatePagerHeight)
			return
		}
		// Measuring a page by hand while its list still has unapplied changes corrupts its view holders
		// (an extension filter change re-emits Explore while it sits hidden behind the store). Such a
		// page lays itself out once it's shown, and its layout listener calls this again.
		if (binding.root.windowVisibility != View.VISIBLE ||
			pages.any { it != null && it.isAttachedToWindow && it.hasPendingAdapterUpdates() }
		) {
			return
		}
		val widthSpec = View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY)
		val heightSpec = View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
		// A list's measure only does the first half of its layout; the second half normally follows in the
		// same frame. Left half-done, the next adapter change skips its pre-layout step and drops a still
		// animating row as a detached view, which crashes when its animation ends. So finish the pass in
		// place right away (the layout callback it fires must not schedule another measure).
		isMeasuringPages = true
		val height = pages.maxOf { page ->
			page?.let {
				it.measure(widthSpec, heightSpec)
				it.layout(it.left, it.top, it.right, it.bottom)
				it.measuredHeight
			} ?: 0
		}
		isMeasuringPages = false
		if (height > 0 && binding.pager.layoutParams.height != height) {
			binding.pager.updateLayoutParams { this.height = height }
		}
	}

	/**
	 * Multi-select of the languages spoken by the installed sources. Unchecking one hides every
	 * source in that language from Explore; the set is stored globally, so it survives installs.
	 */
	private fun showLanguageFilterDialog() {
		val languages = viewModel.sourceLanguages()
		if (languages.isEmpty()) {
			Snackbar.make(requireViewBinding().pager, R.string.no_extensions_installed, Snackbar.LENGTH_SHORT).show()
			return
		}
		// The same chip picker as "merge scanlators"; the count is the number of sources in that language
		showMultiChoiceDialog(
			context = requireContext(),
			icon = R.drawable.ic_language_filter,
			title = getString(R.string.filter_by_language),
			options = languages.map { it.displayName },
			counts = languages.map { it.sourceCount.toString() },
			selectedIndices = languages.indices.filterTo(HashSet()) { languages[it].isEnabled },
			confirmLabel = getString(android.R.string.ok),
			onConfirm = { selected ->
				viewModel.setHiddenLanguages(
					languages.filterIndexed { index, _ -> index !in selected }
						.mapTo(HashSet()) { it.code },
				)
			},
		)
	}

	override fun onDestroyView() {
		actionModeDelegate.removeListener(this)
		pages.fill(null)
		pageAdapters.fill(null)
		manageBadge = null
		sourceSelectionController = null
		super.onDestroyView()
	}

	override fun onActionModeStarted(mode: ActionMode) {
		viewBinding?.pager?.isUserInputEnabled = false
		viewBinding?.header?.tabsKind?.setTabsEnabled(false)
	}

	override fun onActionModeFinished(mode: ActionMode) {
		viewBinding?.pager?.isUserInputEnabled = true
		viewBinding?.header?.tabsKind?.setTabsEnabled(true)
	}

	override fun onListHeaderClick(item: ListHeader, view: View) {
		if (item.payload == R.id.nav_suggestions) {
			router.openSuggestions()
		} else {
			router.openSourcesCatalog()
		}
	}

	override fun onClick(v: View) {
		when (v.id) {
			R.id.button_local -> router.openList(LocalMangaSource, null, null)
			R.id.button_bookmarks -> router.openBookmarks()
			R.id.button_downloads -> router.openDownloads()
		}
	}

	override fun onItemClick(item: MangaSourceItem, view: View) {
		if (sourceSelectionController?.onItemClick(view, item.id) == true) {
			return
		}
		router.openList(item.source, null, null)
	}

	override fun onSourceSettingsClick(item: MangaSourceItem) {
		router.openSourceSettings(item.source)
	}

	override fun onSourceWebsiteClick(item: MangaSourceItem) {
		val url = item.source.homeUrl
		if (url == null) {
			Snackbar.make(requireViewBinding().pager, R.string.operation_not_supported, Snackbar.LENGTH_SHORT).show()
			return
		}
		router.openBrowser(url = url, source = item.source, title = item.source.getTitle(requireContext()))
	}

	override fun onItemLongClick(item: MangaSourceItem, view: View): Boolean {
		return sourceSelectionController?.onItemLongClick(view, item.id) == true
	}

	override fun onItemContextClick(item: MangaSourceItem, view: View): Boolean {
		return sourceSelectionController?.onItemContextClick(view, item.id) == true
	}

	override fun onRetryClick(error: Throwable) = Unit

	override fun onEmptyActionClick() {
		router.openSourcesCatalog(kind = catalogKindForMode())
	}

	/** The manager opens on the tab matching what Explore is currently showing. */
	private fun catalogKindForMode(): org.koitharu.kotatsu.settings.sources.catalog.ExtensionKind =
		when (viewModel.currentMode) {
			org.koitharu.kotatsu.home.ui.model.HomeMode.ANIME -> org.koitharu.kotatsu.settings.sources.catalog.ExtensionKind.ANIME
			org.koitharu.kotatsu.home.ui.model.HomeMode.NOVEL -> org.koitharu.kotatsu.settings.sources.catalog.ExtensionKind.NOVEL
			else -> org.koitharu.kotatsu.settings.sources.catalog.ExtensionKind.MANGA
		}

	override fun onSelectionChanged(controller: ListSelectionController, count: Int) {
		pages.forEach { it?.invalidateItemDecorations() }
	}

	override fun onCreateActionMode(
		controller: ListSelectionController,
		menuInflater: MenuInflater,
		menu: Menu
	): Boolean {
		menuInflater.inflate(R.menu.mode_source, menu)
		return true
	}

	override fun onPrepareActionMode(controller: ListSelectionController, mode: ActionMode?, menu: Menu): Boolean {
		val selectedSources = viewModel.sourcesSnapshot(controller.peekCheckedIds())
		val isSingleSelection = selectedSources.size == 1
		menu.findItem(R.id.action_settings)?.isVisible = isSingleSelection
		menu.findItem(R.id.action_shortcut)?.isVisible = isSingleSelection
		menu.findItem(R.id.action_pin)?.isVisible = selectedSources.all { !it.isPinned }
		menu.findItem(R.id.action_unpin)?.isVisible = selectedSources.all { it.isPinned }
		menu.findItem(R.id.action_disable)?.isVisible = false
		menu.findItem(R.id.action_delete)?.isVisible = false
		return super.onPrepareActionMode(controller, mode, menu)
	}

	override fun onActionItemClicked(controller: ListSelectionController, mode: ActionMode?, item: MenuItem): Boolean {
		val selectedSources = viewModel.sourcesSnapshot(controller.peekCheckedIds())
		if (selectedSources.isEmpty()) {
			return false
		}
		when (item.itemId) {
			R.id.action_settings -> {
				val source = selectedSources.singleOrNull() ?: return false
				router.openSourceSettings(source)
				mode?.finish()
			}

			R.id.action_shortcut -> {
				val source = selectedSources.singleOrNull() ?: return false
				viewModel.requestPinShortcut(source)
				mode?.finish()
			}

			R.id.action_pin -> {
				viewModel.setSourcesPinned(selectedSources, isPinned = true)
				mode?.finish()
			}

			R.id.action_unpin -> {
				viewModel.setSourcesPinned(selectedSources, isPinned = false)
				mode?.finish()
			}

			R.id.action_hide -> {
				viewModel.hideSources(selectedSources)
				mode?.finish()
			}

			else -> return false
		}
		return true
	}

	private fun onOpenManga(manga: Manga) {
		router.openDetails(manga)
	}

	private fun showSuggestionsTip() {
		val listener = DialogInterface.OnClickListener { _, which ->
			viewModel.respondSuggestionTip(which == DialogInterface.BUTTON_POSITIVE)
		}
		BigButtonsAlertDialog.Builder(requireContext())
			.setIcon(R.drawable.ic_suggestion)
			.setTitle(R.string.suggestions_enable_prompt)
			.setPositiveButton(R.string.enable, listener)
			.setNegativeButton(R.string.no_thanks, listener)
			.create()
			.show()
	}

}

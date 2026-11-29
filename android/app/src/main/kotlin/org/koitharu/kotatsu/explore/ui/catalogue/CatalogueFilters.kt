package org.koitharu.kotatsu.explore.ui.catalogue

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/** What the Catalogue feed lists: newest updates or the popular list, optionally narrowed by a keyword. */
data class CatalogueFilters(
	val sort: Sort = Sort.LATEST,
	val query: String = "",
) {
	enum class Sort { LATEST, POPULAR }

	val isActive: Boolean get() = sort != Sort.LATEST || query.isNotBlank()
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun CatalogueFiltersSheet(
	current: CatalogueFilters,
	hideAdult: Boolean,
	adultAllowed: Boolean,
	onHideAdult: (Boolean) -> Unit,
	onApply: (CatalogueFilters) -> Unit,
	onDismiss: () -> Unit,
) {
	var sort by remember { mutableStateOf(current.sort) }
	var query by remember { mutableStateOf(current.query) }
	ModalBottomSheet(onDismissRequest = onDismiss) {
		Column(
			Modifier.verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 32.dp),
			verticalArrangement = Arrangement.spacedBy(12.dp),
		) {
			Text("Catalogue filters", style = MaterialTheme.typography.titleLarge)
			Text("Sort by", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
			FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
				FilterChip(sort == CatalogueFilters.Sort.LATEST, { sort = CatalogueFilters.Sort.LATEST }, { Text("Latest updates") })
				FilterChip(sort == CatalogueFilters.Sort.POPULAR, { sort = CatalogueFilters.Sort.POPULAR }, { Text("Popular") })
			}
			Text("Keyword", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
			OutlinedTextField(
				value = query,
				onValueChange = { query = it },
				singleLine = true,
				placeholder = { Text("Search inside the chosen sources") },
				modifier = Modifier.fillMaxWidth(),
			)
			FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
				FilterChip(
					selected = hideAdult,
					onClick = { onHideAdult(!hideAdult) },
					label = { Text("Hide adult titles") },
				)
			}
			Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
				OutlinedButton(onClick = { onApply(CatalogueFilters()) }) { Text("Reset") }
				Button(onClick = { onApply(CatalogueFilters(sort, query.trim())) }) { Text("Apply") }
			}
		}
	}
}

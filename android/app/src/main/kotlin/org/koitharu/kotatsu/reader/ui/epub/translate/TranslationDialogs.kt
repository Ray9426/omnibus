package org.koitharu.kotatsu.reader.ui.epub.translate

import android.content.Context
import android.graphics.Typeface
import android.text.InputType
import android.view.Gravity
import android.view.ViewGroup
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.net.toUri
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import org.koitharu.kotatsu.reader.ui.epub.NovelTranslationLanguages

/** The two questions translation asks: may this text be sent there, and what must always read the same. */
object TranslationDialogs {

	/**
	 * Shown once per provider, before the first chapter text leaves the device. [onResult] gets the redaction choices
	 * when the person approves, or null when they decline.
	 */
	fun showConsent(context: Context, request: TranslationConsentRequest, onResult: (TranslationPrivacy?) -> Unit) {
		var links = request.privacy.redactLinks
		var numbers = request.privacy.redactNumbers
		val hosts = request.provider.endpoints.map { it.toUri().host ?: it }.distinct()
		val message = buildString {
			append("Chapter text will be sent to ${request.provider.label}:\n")
			hosts.forEach { append("  • $it\n") }
			append("\nLanguages: ${NovelTranslationLanguages.nameOf(request.sourceLanguage)} → ")
			append(NovelTranslationLanguages.nameOf(request.targetLanguage))
			append("\nThis chapter: about ${request.characterCount} characters in ${request.segmentCount} passages. ")
			append("The same happens for every chapter you read or download translated.")
			append("\n\nThe start of what would be sent:\n“${request.sample.trim()}”")
			append("\n\nGlossary terms never leave the device. Also keep on the device:")
		}
		MaterialAlertDialogBuilder(context)
			.setTitle("Send text to a translation service?")
			.setMessage(message)
			.setMultiChoiceItems(
				arrayOf("Links and email addresses", "Long numbers (phone numbers, IDs)"),
				booleanArrayOf(links, numbers),
			) { _, which, checked -> if (which == 0) links = checked else numbers = checked }
			.setCancelable(false)
			.setPositiveButton("Send and translate") { _, _ -> onResult(TranslationPrivacy(links, numbers)) }
			.setNegativeButton("Turn translation off") { _, _ -> onResult(null) }
			.show()
	}

	/** Review of an earlier answer: change what is held back, or take the approval back. */
	fun showPrivacySettings(
		context: Context,
		provider: TranslationProvider,
		isApproved: Boolean,
		privacy: TranslationPrivacy,
		onSave: (TranslationPrivacy) -> Unit,
		onRevoke: () -> Unit,
	) {
		var links = privacy.redactLinks
		var numbers = privacy.redactNumbers
		val hosts = provider.endpoints.map { it.toUri().host ?: it }.distinct().joinToString(", ")
		val status = if (isApproved) "Approved: chapter text is sent to $hosts." else "Not approved yet: you will be asked before anything is sent to $hosts."
		MaterialAlertDialogBuilder(context)
			.setTitle("Cloud translation privacy")
			.setMessage("$status\n\nKeep on the device:")
			.setMultiChoiceItems(
				arrayOf("Links and email addresses", "Long numbers (phone numbers, IDs)"),
				booleanArrayOf(links, numbers),
			) { _, which, checked -> if (which == 0) links = checked else numbers = checked }
			.setPositiveButton("Save") { _, _ -> onSave(TranslationPrivacy(links, numbers)) }
			.setNeutralButton(if (isApproved) "Withdraw approval" else null) { _, _ -> onRevoke() }
			.setNegativeButton(android.R.string.cancel, null)
			.show()
	}

	/** Edits one series' glossary as text, one entry per line, and whether honorifics are kept. */
	fun showGlossaryEditor(context: Context, glossary: SeriesGlossary, onSave: (SeriesGlossary) -> Unit) {
		val density = context.resources.displayMetrics.density
		val pad = (20 * density).toInt()
		val hint = TextView(context).apply {
			text = "One per line: original => translation. Add | name for a character name (honorifics attach to it). " +
				"The same wording is used in every chapter, on every device that syncs."
			textSize = 13f
		}
		val input = EditText(context).apply {
			setText(GlossaryText.format(glossary.entries))
			inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
			typeface = Typeface.MONOSPACE
			gravity = Gravity.TOP or Gravity.START
			minLines = 6
			setHorizontallyScrolling(false)
		}
		val honorifics = CheckBox(context).apply {
			text = "Keep honorifics (-san, -kun, -sama …) after names"
			isChecked = glossary.retainHonorifics
		}
		val column = LinearLayout(context).apply {
			orientation = LinearLayout.VERTICAL
			setPadding(pad, pad / 2, pad, 0)
			addView(hint, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
			addView(input, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
			addView(honorifics, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
		}
		MaterialAlertDialogBuilder(context)
			.setTitle("Translation glossary" + (glossary.title?.let { " · $it" } ?: ""))
			.setView(ScrollView(context).apply { addView(column) })
			.setPositiveButton("Save") { _, _ ->
				onSave(
					glossary.copy(
						entries = GlossaryText.parse(input.text.toString()),
						retainHonorifics = honorifics.isChecked,
					),
				)
			}
			.setNegativeButton(android.R.string.cancel, null)
			.show()
	}
}

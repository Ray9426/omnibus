package org.koitharu.kotatsu.reader.ui.epub.translate

import android.content.Context
import androidx.core.content.edit
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

/** A remote service chapter text can be sent to. Consent is asked, and remembered, per provider. */
enum class TranslationProvider(val id: String, val label: String, val endpoints: List<String>) {

	GOOGLE_WEB(
		id = "google-web",
		label = "Google Translate (public web endpoint)",
		endpoints = listOf(
			"https://translate.googleapis.com/translate_a/single",
			"https://translate.google.com/translate_a/single",
		),
	),
}

/** What is taken out of the text before it is sent. The glossary's terms are always kept out; these are extra. */
data class TranslationPrivacy(
	val redactLinks: Boolean = true,
	val redactNumbers: Boolean = false,
)

/** What the person is asked to approve: where the text goes, how much of it, and what stays behind. */
class TranslationConsentRequest(
	val provider: TranslationProvider,
	val sourceLanguage: String,
	val targetLanguage: String,
	val segmentCount: Int,
	val characterCount: Int,
	/** The start of what would be sent, as it would be sent (after redaction), so there are no surprises. */
	val sample: String,
	val privacy: TranslationPrivacy,
)

/** Thrown inside the translator when a chapter must not be sent yet; the chapter just opens untranslated. */
class TranslationConsentRequiredException : Exception("Translation needs approval first")

/**
 * The person's answer for each provider, kept on this device only (it is deliberately not part of cloud sync: each
 * device asks for itself).
 */
@Singleton
class TranslationConsentStore @Inject constructor(
	@ApplicationContext context: Context,
) {

	private val prefs = context.getSharedPreferences("deepsync_translation_consent", Context.MODE_PRIVATE)

	fun isApproved(provider: TranslationProvider): Boolean = prefs.getBoolean("approved:${provider.id}", false)

	fun privacy(provider: TranslationProvider) = TranslationPrivacy(
		redactLinks = prefs.getBoolean("redact_links:${provider.id}", true),
		redactNumbers = prefs.getBoolean("redact_numbers:${provider.id}", false),
	)

	fun approve(provider: TranslationProvider, privacy: TranslationPrivacy) = prefs.edit {
		putBoolean("approved:${provider.id}", true)
		putBoolean("redact_links:${provider.id}", privacy.redactLinks)
		putBoolean("redact_numbers:${provider.id}", privacy.redactNumbers)
	}

	/** Changes what is held back without changing whether the provider is approved. */
	fun setPrivacy(provider: TranslationProvider, privacy: TranslationPrivacy) = prefs.edit {
		putBoolean("redact_links:${provider.id}", privacy.redactLinks)
		putBoolean("redact_numbers:${provider.id}", privacy.redactNumbers)
	}

	fun revoke(provider: TranslationProvider) = prefs.edit { putBoolean("approved:${provider.id}", false) }
}

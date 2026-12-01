package org.koitharu.kotatsu.reader.ui.tts

import org.json.JSONArray
import org.json.JSONObject

/**
 * One text-to-speech correction: [word] is what the book says, [replacement] is what the voice
 * should say instead. An empty [replacement] skips the word. A [word] written as `/pattern/` is a
 * regular expression (the replacement may then use `$1`-style groups).
 */
data class TtsRule(
	val word: String,
	val replacement: String = "",
	val wholeWord: Boolean = true,
	val caseSensitive: Boolean = false,
	val enabled: Boolean = true,
) {
	val isRegex: Boolean
		get() = word.length >= 3 && word.startsWith('/') && word.endsWith('/')

	/** Null when the rule is switched off, empty or its regular expression does not compile. */
	internal fun compile(): Pair<Regex, String>? {
		if (!enabled || word.isEmpty()) return null
		val options = if (caseSensitive) emptySet() else setOf(RegexOption.IGNORE_CASE)
		return runCatching {
			if (isRegex) {
				Regex(word.substring(1, word.length - 1), options) to replacement
			} else {
				val quoted = Regex.escape(word)
				val pattern = if (wholeWord) "(?<![\\p{L}\\p{N}_])$quoted(?![\\p{L}\\p{N}_])" else quoted
				Regex(pattern, options) to Regex.escapeReplacement(replacement)
			}
		}.getOrNull()
	}
}

/** Reads, stores and applies the user's pronunciation and skip rules. */
object TtsTextRules {

	fun parse(json: String): List<TtsRule> = runCatching {
		val array = JSONArray(json)
		List(array.length()) { index ->
			val item = array.getJSONObject(index)
			TtsRule(
				word = item.optString("word"),
				replacement = item.optString("replacement"),
				wholeWord = item.optBoolean("wholeWord", true),
				caseSensitive = item.optBoolean("caseSensitive", false),
				enabled = item.optBoolean("enabled", true),
			)
		}.filter { it.word.isNotEmpty() }
	}.getOrDefault(emptyList())

	fun serialize(rules: List<TtsRule>): String {
		val array = JSONArray()
		rules.forEach { rule ->
			array.put(
				JSONObject()
					.put("word", rule.word)
					.put("replacement", rule.replacement)
					.put("wholeWord", rule.wholeWord)
					.put("caseSensitive", rule.caseSensitive)
					.put("enabled", rule.enabled),
			)
		}
		return array.toString()
	}

	/** Everything except letters, digits, whitespace and the punctuation a voice needs for its rhythm. */
	private val SYMBOLS = Regex("""[^\p{L}\p{N}\p{M}\s.,!?;:'"’‘“”()\-–—…]""")
	private val SPACES = Regex("""[ \t]{2,}""")

	/** Applies [rules] (pronunciations first, then skipped words) and optionally strips symbols. */
	fun compileAll(pronunciations: List<TtsRule>, skipped: List<TtsRule>, skipSymbols: Boolean): Compiled =
		Compiled(
			steps = (pronunciations + skipped.map { it.copy(replacement = "") }).mapNotNull { it.compile() },
			skipSymbols = skipSymbols,
		)

	class Compiled internal constructor(
		private val steps: List<Pair<Regex, String>>,
		private val skipSymbols: Boolean,
	) {
		val isEmpty: Boolean get() = steps.isEmpty() && !skipSymbols

		fun apply(text: String): String {
			if (isEmpty) return text
			var result = text
			for ((regex, replacement) in steps) {
				// A bad group reference in a user's regex replacement must not stop the reading.
				result = runCatching { regex.replace(result, replacement) }.getOrDefault(result)
			}
			if (skipSymbols) result = SYMBOLS.replace(result, " ")
			return SPACES.replace(result, " ").trim()
		}
	}
}

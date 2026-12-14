package org.koitharu.kotatsu.scrobbling.anilist.data

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.koitharu.kotatsu.R
import javax.inject.Inject
import javax.inject.Singleton

/**
 * 中文标题解析。
 *
 * AniList 的 GraphQL 接口没有「中文字段」——`MediaTitle` 只有 romaji / english / native /
 * userPreferred 四个值，`UserTitleLanguage` 枚举里也没有 CHINESE。但官方数据里确实带中文：
 *  1. `synonyms` —— 社区录入的别名，接口直接返回；
 *  2. `native` —— CN 出品的作品原生标题就是中文。
 *
 * 另外还有社区维护的对照表（`res/raw/zh_anilist_titles.json`），补官方 synonyms 缺的那些。
 * 表里的名字是繁体，这里带一份繁→简映射（`res/raw/zh_t2s.json`）统一转成简体。
 *
 * 三层按优先级取：对照表 → 官方 synonyms → CN 作品的 native。都没有就返回 null，由调用方
 * 回落到官方标题。
 */
@Singleton
class AniListChineseTitles @Inject constructor(
	@ApplicationContext private val context: Context,
) {

	private val mutex = Mutex()

	@Volatile
	private var table: Table? = null

	/** 对照表里的中文标题；没有就返回 null。 */
	suspend fun lookup(anilistId: Long): String? {
		return load().titles[anilistId]
	}

	/**
	 * 从官方 synonyms 里挑出中文名（社区录入，可能有繁体，转成简体）。
	 * 含假名的日文名不算中文 —— 「進撃の巨人」是日文原名，不是中文译名。
	 */
	suspend fun fromSynonyms(synonyms: List<String>): String? {
		val t2s = load().t2s
		var best: String? = null
		var bestWasSimplified = false
		for (raw in synonyms) {
			if (raw.isBlank() || !raw.hasHan() || raw.hasKana()) continue
			val simp = t2s.toSimplified(raw).trim()
			if (simp.isBlank() || !simp.hasHan() || simp.hasKana()) continue
			val wasSimplified = simp == raw.trim()
			val current = best
			if (current == null || (wasSimplified && !bestWasSimplified) ||
				(wasSimplified == bestWasSimplified && simp.length > current.length)
			) {
				best = simp
				bestWasSimplified = wasSimplified
			}
		}
		return best
	}

	private suspend fun load(): Table {
		table?.let { return it }
		return mutex.withLock {
			table?.let { return it }
			val parsed = withContext(Dispatchers.IO) { parse() }
			table = parsed
			parsed
		}
	}

	private fun parse(): Table = try {
		val titlesRaw = context.resources.openRawResource(R.raw.zh_anilist_titles).use {
			it.readBytes().toString(Charsets.UTF_8)
		}
		val t2sRaw = context.resources.openRawResource(R.raw.zh_t2s).use {
			it.readBytes().toString(Charsets.UTF_8)
		}
		val titlesFile = json.decodeFromString(TitlesFile.serializer(), titlesRaw)
		val t2sFile = json.decodeFromString(T2SFile.serializer(), t2sRaw)
		Table(
			titles = titlesFile.entries.mapNotNull { (k, v) -> k.toLongOrNull()?.let { it to v } }.toMap(),
			t2s = T2S(t2sFile.chars, t2sFile.phrases),
		)
	} catch (e: Throwable) {
		Table(emptyMap(), T2S(emptyMap(), emptyMap()))
	}

	private data class Table(
		val titles: Map<Long, String>,
		val t2s: T2S,
	)

	/** 繁→简：词组级优先（长的先替），再逐字。 */
	private class T2S(
		private val chars: Map<String, String>,
		private val phrases: Map<String, String>,
	) {
		private val phraseKeys = phrases.keys.sortedByDescending { it.length }

		fun toSimplified(input: String): String {
			var out = input
			for (key in phraseKeys) {
				if (out.contains(key)) out = out.replace(key, phrases.getValue(key))
			}
			val sb = StringBuilder(out.length)
			for (ch in out) {
				sb.append(chars[ch.toString()] ?: ch.toString())
			}
			return sb.toString()
		}
	}

	@Serializable
	private data class TitlesFile(
		@SerialName("_comment") val comment: String = "",
		val entries: Map<String, String> = emptyMap(),
	)

	@Serializable
	private data class T2SFile(
		@SerialName("_comment") val comment: String = "",
		val chars: Map<String, String> = emptyMap(),
		val phrases: Map<String, String> = emptyMap(),
	)

	private companion object {
		private val json = Json { ignoreUnknownKeys = true }

		/** 汉字（含扩展 A 区） */
		private fun String.hasHan(): Boolean = any { it.code in 0x3400..0x9FFF }

		/** 平假名 / 片假名 */
		private fun String.hasKana(): Boolean = any { it.code in 0x3040..0x30FF }
	}
}

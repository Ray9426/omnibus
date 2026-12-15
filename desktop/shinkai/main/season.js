'use strict'
// 季度工具 —— 主页「本季热门」「下季待播」两行专用。
//
// 为什么单独一个模块：季节要按**当前日期**算，而且两个 provider 的口径不一样
// （AniList 有 season/seasonYear 标签，Bangumi 只有首播日期 air_date），
// 两端（desktop/yomi 与 desktop/shinkai）各有一份 main/ 目录，逻辑必须一模一样，
// 所以放一处被 api.js 与 bangumi.js 共同引用，免得各写一份、以后必然漂移。
//
// 【口径】一个「季」= 一个自然季度：
//   Q1 = 1-3 月   Q2 = 4-6 月   Q3 = 7-9 月   Q4 = 10-12 月
//
//   AniList 的 season 标签按「放送档期」记，冬季档跨年：
//     WINTER Y = 上一年 12 月 ~ 当年 3 月
//     SPRING Y = 当年 4 ~ 6 月
//     SUMMER Y = 当年 7 ~ 9 月
//     FALL   Y = 当年 10 ~ 12 月
//   季度 → 标签：Q1→WINTER Y、Q2→SPRING Y、Q3→SUMMER Y、Q4→FALL Y。
//   实测（2026-12）：FALL 2026 的开播日落在 10~12 月、WINTER 2027 落在 12 月~次年 3 月，对得上。
//
//   Bangumi 没有 season 字段，只有首播日期（air_date），用同一套季度窗口的日期区间来等价。
const pad = (n) => String(n).padStart(2, '0')

// 季度序号：0=1-3 月，1=4-6 月，2=7-9 月，3=10-12 月
const quarterOf = (month) => Math.floor((month - 1) / 3)
// 季度 → AniList 季节标签
const SEASON_OF_QUARTER = ['WINTER', 'SPRING', 'SUMMER', 'FALL']

// 一个季度的起止日期（Bangumi 用 air_date 区间）
function quarterRange(q, year) {
  const startMonth = q * 3 + 1
  const lastDay = new Date(year, startMonth + 2, 0).getDate()
  return { from: `${year}-${pad(startMonth)}-01`, to: `${year}-${pad(startMonth + 2)}-${pad(lastDay)}` }
}

// 本季（offset 0）或下一季（offset 1）：
// { quarter, year, from, to, season, seasonYear }
function window(offset = 0, now = new Date()) {
  const y = now.getFullYear()
  const q = quarterOf(now.getMonth() + 1) + offset
  const year = y + Math.floor(q / 4)
  const idx = ((q % 4) + 4) % 4
  return { quarter: idx, year, ...quarterRange(idx, year), season: SEASON_OF_QUARTER[idx], seasonYear: year }
}

module.exports = { window, quarterRange, SEASON_OF_QUARTER }

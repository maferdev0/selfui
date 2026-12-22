import type { Db } from './db.js'
import type { CapabilityOverrides } from './llm/capabilities.js'

export interface SettingsMap {
  historyDepth: number
  maxBranches: number
  siteName: string
  locale: 'es' | 'en'
  maxForkDepth: number
  hiddenModels: string[]
  currentModel: string | null
  currentEffort: 'low' | 'medium' | 'high'
  modelOverrides: CapabilityOverrides
  /** «Sitio en construcción»: los visitantes ven esa página en vez del sitio. */
  construction: boolean
  /** null: sin personalizar, vale el texto de fábrica en el idioma por defecto (`constructionText()`). */
  constructionText: string | null
  constructionNote: string
}

const DEFAULTS: SettingsMap = {
  historyDepth: 10,
  maxBranches: 20,
  siteName: '',
  locale: 'es',
  maxForkDepth: 10,
  hiddenModels: [],
  currentModel: null,
  currentEffort: 'medium',
  modelOverrides: {},
  construction: true,
  constructionText: null,
  constructionNote: '',
}

export class Settings {
  constructor(private db: Db) {}

  get<K extends keyof SettingsMap>(key: K): SettingsMap[K] {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
    if (!row) return structuredClone(DEFAULTS[key])
    return JSON.parse(row.value) as SettingsMap[K]
  }

  set<K extends keyof SettingsMap>(key: K, value: SettingsMap[K]): void {
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value))
  }
}

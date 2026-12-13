import type { WordItemPayload } from './study-item';

export interface CatalogCategory {
  id: string;
  label: string;
}

export interface CatalogPackMeta {
  id: string;
  name: string;
  description: string;
  category: string;
  level: string;
  wordCount: number;
  exampleCoverage?: number;
  hasExamples: boolean;
  hasPhonetics: boolean;
  file: string;
  sizeBytes: number;
  version: string;
  tags: string[];
  source: string;
  previewWords: string[];
}

export interface WordbookCatalog {
  schemaVersion: number;
  updatedAt: string;
  repo: string;
  categories: CatalogCategory[];
  packs: CatalogPackMeta[];
}

export interface WordbookPackFile {
  id: string;
  version: string;
  words: WordItemPayload[];
}

export interface InstalledPackInfo {
  packId: string;
  version: string;
  collectionId: string;
  wordCount: number;
}

export interface CatalogFetchResult {
  catalog: WordbookCatalog;
  sourceUrl: string;
  fromCache: boolean;
  fetchedAt: number;
  installedByPackId: Record<string, InstalledPackInfo>;
}

export interface InstallPackResult {
  collectionId: string;
  packId: string;
  version: string;
  addedCount: number;
  updatedCount: number;
  totalCount: number;
  mode: 'installed' | 'updated';
}

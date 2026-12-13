export type MasteryStatus = 'new' | 'learning' | 'hard' | 'known';

export type StudyItemType = 'word' | 'chunk';

export type CollectionKind = 'wordbook' | 'media_pack';

export interface WordItemPayload {
  term: string;
  phoneticUs?: string;
  phoneticUk?: string;
  partOfSpeech?: string;
  meaningZh: string;
  meaningEn?: string;
  exampleEn?: string;
  exampleZh?: string;
  pronunciationTip?: string;
  tags: string[];
}

/**
 * Reserved for P1 Video/Audio Intensive Listening & Linked-Speech Chunk Slicing.
 */
export interface ChunkItemPayload {
  mediaSourceId: string;
  startMs: number;
  endMs: number;
  transcript: string;
  translationZh?: string;
  linkingNotes: string[];
  tags: string[];
}

export interface StudyItemBase {
  id: string;
  collectionId: string;
  itemType: StudyItemType;
  masteryStatus: MasteryStatus;
  isStarred: boolean;
  listenCount: number;
  hardCount: number;
  reviewStage: number;
  nextReviewAt: number | null;
  lastListenedAt: number | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface WordStudyItem extends StudyItemBase {
  itemType: 'word';
  payload: WordItemPayload;
}

export interface ChunkStudyItem extends StudyItemBase {
  itemType: 'chunk';
  payload: ChunkItemPayload;
}

export type StudyItem = WordStudyItem | ChunkStudyItem;

export interface StudyCollection {
  id: string;
  name: string;
  description: string;
  kind: CollectionKind;
  sourcePackId?: string;
  sourcePackVersion?: string;
  currentGroupIndex: number;
  createdAt: number;
  updatedAt: number;
}

export interface CollectionWithStats extends StudyCollection {
  totalCount: number;
  knownCount: number;
  hardCount: number;
  starredCount: number;
  dueCount: number;
}

export function isWordStudyItem(item: StudyItem): item is WordStudyItem {
  return item.itemType === 'word';
}

export function isChunkStudyItem(item: StudyItem): item is ChunkStudyItem {
  return item.itemType === 'chunk';
}

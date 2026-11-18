import type { TuRows, TuNotifications } from '../model/types';
export type TuExportScope =
  | { kind: 'all' }
  | { kind: 'folder'; folderId: string | null }
  | { kind: 'range'; from: string; to: string };
export type TuExportSource = { rows: TuRows; today: string; scope: TuExportScope; notifications?: TuNotifications };

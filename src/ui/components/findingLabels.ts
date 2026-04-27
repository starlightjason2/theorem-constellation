import { FindingKind } from '../../utils/types';

export const KIND_LABEL: Record<FindingKind, string> = {
  'broken-file': 'Broken file',
  'broken-anchor': 'Broken anchor',
  duplicate: 'Duplicate',
  redundant: 'Redundant',
};

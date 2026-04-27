import type { Issue } from '../../utils/issues';

export enum IssueLabel {
  BrokenFile = 'Broken file',
  BrokenAnchor = 'Broken anchor',
  Duplicate = 'Duplicate',
  Redundant = 'Redundant',
}

export const labelForKind = (kind: Issue['kind']): IssueLabel => {
  switch (kind) {
    case 'broken-file': return IssueLabel.BrokenFile;
    case 'broken-anchor': return IssueLabel.BrokenAnchor;
    case 'duplicate': return IssueLabel.Duplicate;
    case 'redundant': return IssueLabel.Redundant;
  }
};

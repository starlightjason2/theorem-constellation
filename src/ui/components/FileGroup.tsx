import * as React from 'react';
import type { KnowledgeGraph } from '../../models/knowledgeGraph';
import type { Issue } from '../../utils/issues';
import { labelForKind } from './issueLabels';

export interface FileGroupProps {
  path: string;
  issues: Issue[];
  graph: KnowledgeGraph;
}

export const FileGroup = ({ path, issues, graph }: FileGroupProps): React.ReactElement => {
  return (
    <div className="tc-file">
      <strong>{path}</strong>
      <ul>
        {issues.map((i, k) => (
          <li key={k}>
            <span className="tc-line">L{i.link.line + 1}</span>{' '}
            <span className="tc-kind">{labelForKind(i.kind)}</span>{' '}
            <code>{i.link.raw}</code>{' '}
            <span className="tc-name">"{graph.displayName(i.link)}"</span>
          </li>
        ))}
      </ul>
    </div>
  );
};

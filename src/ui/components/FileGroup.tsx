import * as React from 'react';
import { VaultIndex } from '../../models/vaultIndex';
import { linkName } from '../../utils/helpers';
import { Finding } from '../../utils/types';
import { KIND_LABEL } from './findingLabels';

export interface FileGroupProps {
  path: string;
  findings: Finding[];
  index: VaultIndex;
}

export const FileGroup = ({ path, findings, index }: FileGroupProps): React.ReactElement => {
  return (
    <div className="tc-file">
      <strong>{path}</strong>
      <ul>
        {findings.map((f, i) => (
          <li key={i}>
            <span className="tc-line">L{f.link.line + 1}</span>{' '}
            <span className="tc-kind">{KIND_LABEL[f.kind]}</span>{' '}
            <code>{f.link.raw}</code>{' '}
            <span className="tc-name">"{linkName(index, f.link, f.file.absPath)}"</span>
          </li>
        ))}
      </ul>
    </div>
  );
};

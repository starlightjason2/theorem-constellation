import { Diagnoser, DiagnosticRule } from '../models/rules';
import { LinkGraph } from '../models/graph';
import { Finding, VaultReader } from '../utils/types';
import { VaultIndex } from '../models/vaultIndex';

export interface ScanResult {
  index: VaultIndex;
  graph: LinkGraph;
  findings: Finding[];
}

export interface ScanConfig {
  maxDepth: number;
  rules: DiagnosticRule[];
}

/**
 * Orchestrates a full scan: index -> graph -> diagnostics. Caching is the
 * caller's responsibility; the service is intentionally stateless so each
 * invocation reflects the latest vault contents.
 */
export class ScannerService {
  constructor(
    private readonly reader: VaultReader,
    private readonly config: ScanConfig,
  ) { }

  async scan(): Promise<ScanResult> {
    const index = await VaultIndex.build(this.reader);
    const graph = new LinkGraph(index, this.config.maxDepth);
    const findings = new Diagnoser(this.config.rules).diagnose(index, graph);
    return { index, graph, findings };
  }
}

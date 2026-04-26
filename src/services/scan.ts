import { Diagnoser, DiagnosticRule } from '../rules';
import { LinkGraph } from '../graph';
import { VaultIndex } from '../vaultIndex';
import { Finding, VaultReader } from '../types';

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
export class ScanService {
  constructor(
    private readonly reader: VaultReader,
    private readonly config: ScanConfig,
  ) {}

  async scan(): Promise<ScanResult> {
    const index = await VaultIndex.build(this.reader);
    const graph = new LinkGraph(index, this.config.maxDepth);
    const findings = new Diagnoser(this.config.rules).diagnose(index, graph);
    return { index, graph, findings };
  }
}

import { KnowledgeGraph } from "./knowledgeGraph";

export class Fixer {
    /** anchor-uuid → node lookup. Globally unique by construction. */
    readonly graph: KnowledgeGraph;

    /**
     * Build the entire graph synchronously from already-parsed callouts.
     * Field initializers run before this body, so `duplicateLinks` and
     * `redundantLinks` are live `[]` when `collectEdges` pushes into them.
     */
    constructor(graph: KnowledgeGraph) {
        this.graph = graph
    }

    public fixDuplicates(filePath?: string) {
        this.graph.duplicateLinks.forEach(link => {
            // fix
        })
    }

    public fixRedundancies(filePath?: string) {
        this.graph.findRedundancies(filePath)
            .forEach(link => {
                // fix
            })
    }
}
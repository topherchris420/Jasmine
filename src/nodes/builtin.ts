import { sourceHandlers } from './sources.ts';
import { documentHandlers } from './documents.ts';
import { aiHandlers } from './ai.ts';
import { appHandlers } from './apps.ts';
import { arHandlers } from './ar.ts';
import { coreHandlers } from './core.ts';
import { evidenceHandler } from './evidence.ts';
import { ragHandlers } from './rag.ts';
import { selfHandlers } from './self.ts';
import { NodeRegistry } from './types.ts';

/** Every node type Jasmine can run: triggers, responses, logic, AI, RAG/vector/memory, data, app integrations and her self-model. */
export function defaultRegistry(): NodeRegistry {
  return new NodeRegistry([...coreHandlers, ...aiHandlers, ...ragHandlers, evidenceHandler, ...appHandlers, ...documentHandlers, ...arHandlers, ...sourceHandlers, ...selfHandlers]);
}

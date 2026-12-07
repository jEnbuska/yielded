# The source folders

![Where things are in src/](folder-structure.svg)

A map of `src/`. The rules for working in it are in [CLAUDE.md](CLAUDE.md).

| Folder              | What's in it                                                                                                                                                                                                                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`          | The public API: `Yielded`, and the `IYielded`, `IAsyncYielded` and `IParallelYielded` types.                                                                                                                                                                                       |
| `from/`             | `Yielded.from`: how it reads its source (`index.ts`), its page (`README.md`) and the tests of sources (`tests/`).                                                                                                                                                                  |
| `operators/<name>/` | One operator each: its interface and implementations (`index.ts`), its page (`README.md`, where it's written) and its own tests (`tests/`). `operators/utils/` holds their shared helpers, and `operators/types.ts` the operators every flow has.                                  |
| `resolvers/<name>/` | One resolver each, in the same layout. `resolvers/utils/` holds their shared helpers, and `resolvers/types.ts` the resolvers every flow has and `IResolverResult`.                                                                                                                 |
| `flows/<flow>/`     | One flow each, `sync/`, `async/` and `parallel/`: its class, its resolver class, its runner (none in the sync flow), its source (`ParallelGenerator` in the parallel flow) and its `types.ts`, which lists the flow's methods. `flows/types.ts` holds the types that vary by flow. |
| `pipeline/`         | What every flow uses to run and stop a pipeline: `IPipelineSignal` and `PipelineController`, `PipelineRunner` and `abortable`. [STOPPING.md](pipeline/STOPPING.md) describes how a pipeline stops.                                                                                 |
| `utils/`            | General helpers: counts, `describe`, `ignoreError` and the parallel helpers.                                                                                                                                                                                                       |

Each flow's class is built in layers. `Yielded` extends `YieldedResolver`, which adds the resolvers and the iterator methods of the pipeline's last step, over `Iterator.from(source)` and the native helpers. `AsyncYielded` extends `AsyncYieldedResolver`, which extends `AsyncPipelineRunner`, which extends `PipelineRunner`, and `ParallelYielded` is built the same way.

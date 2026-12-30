import type { QueryExecutor } from "./catalog/trackiha-source.model.js";

/** Database transactions must use one connection and commit only after work succeeds. */
export type TransactionalQueryExecutor = QueryExecutor & {
  transaction<T>(work:(tx:QueryExecutor)=>Promise<T>):Promise<T>;
};

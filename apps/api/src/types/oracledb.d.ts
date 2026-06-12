/** Minimal ambient types for node-oracledb (v7 ships no bundled .d.ts). Only the surface we use. */
declare module 'oracledb' {
  export interface ExecuteOptions {
    outFormat?: number;
    maxRows?: number;
    fetchArraySize?: number;
  }
  export interface Result<T> {
    rows?: T[];
  }
  export interface Connection {
    callTimeout: number;
    execute<T = unknown>(sql: string, binds?: Record<string, unknown>, options?: ExecuteOptions): Promise<Result<T>>;
    close(): Promise<void>;
  }
  export interface Pool {
    getConnection(): Promise<Connection>;
    close(drainSeconds?: number): Promise<void>;
  }
  export interface PoolAttributes {
    user?: string;
    password?: string;
    connectString?: string;
    poolMin?: number;
    poolMax?: number;
    poolTimeout?: number;
    stmtCacheSize?: number;
    queueTimeout?: number;
  }
  interface OracleDb {
    OUT_FORMAT_OBJECT: number;
    CLOB: number;
    fetchAsString: number[];
    createPool(attrs: PoolAttributes): Promise<Pool>;
  }
  const oracledb: OracleDb;
  export default oracledb;
}

// Metro-only entry: the generated migrations.js imports .sql files, which Metro inlines with
// babel-plugin-inline-import. Node tests read drizzle/*.sql directly instead.
export { default as migrations } from '../drizzle/migrations';

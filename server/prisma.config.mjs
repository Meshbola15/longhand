// The device database (SQLite). The cloud one has its own config file.
import { defineConfig } from 'prisma/config'

export default defineConfig({
  schema: 'prisma/device/schema.prisma',
  migrations: { path: 'prisma/device/migrations' },
  datasource: { url: 'file:./migrate.db' },
})

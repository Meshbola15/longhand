-- CreateTable
CREATE TABLE "Record" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "collection" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "data" TEXT NOT NULL,
    "deleted" BOOLEAN NOT NULL,
    "editedAt" REAL NOT NULL,
    "page" TEXT,
    "base" TEXT,
    "rev" INTEGER NOT NULL,
    "dirty" BOOLEAN NOT NULL,
    "problem" TEXT
);

-- CreateTable
CREATE TABLE "Meta" (
    "one" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "value" TEXT NOT NULL
);


-- Rows created before the UI has loaded (CLI, API) need the default workspace to exist.
INSERT INTO "Workspace" ("id", "name", "description", "isDefault", "createdAt", "updatedAt")
VALUES ('default-workspace-id', 'Main Workspace', 'Default workspace', true, NOW(), NOW())
ON CONFLICT ("id") DO NOTHING;

INSERT INTO roles (
  id,
  name,
  description,
  is_system,
  sort_order,
  created_at,
  updated_at
)
SELECT
  gen_random_uuid(),
  'Super Admin',
  'Unrestricted system control',
  true,
  1,
  now(),
  now()
WHERE NOT EXISTS (
  SELECT 1 FROM roles WHERE name = 'Super Admin'
);

UPDATE roles
SET
  description = 'Unrestricted system control',
  is_system = true,
  sort_order = 1,
  updated_at = now()
WHERE name = 'Super Admin';

UPDATE roles
SET
  description = 'Broad operational administration without Super Admin system privileges',
  is_system = true,
  sort_order = 2,
  updated_at = now()
WHERE name = 'Administrator';

UPDATE users
SET
  role_id = (SELECT id FROM roles WHERE name = 'Super Admin'),
  token_version = token_version + 1,
  updated_at = now()
WHERE full_name = 'Super Admin';

DELETE FROM role_permissions
WHERE role_id = (SELECT id FROM roles WHERE name = 'Super Admin');

INSERT INTO role_permissions (role_id, permission_key)
SELECT r.id, p.key
FROM roles r
CROSS JOIN permissions p
WHERE r.name = 'Super Admin';

DELETE FROM role_permissions
WHERE role_id = (SELECT id FROM roles WHERE name = 'Administrator');

INSERT INTO role_permissions (role_id, permission_key)
SELECT r.id, p.key
FROM roles r
CROSS JOIN permissions p
WHERE r.name = 'Administrator'
  AND p.key NOT IN (
    'couriers.credentials',
    'couriers.mappings',
    'settings.manage',
    'audit.view',
    'backups.manage',
    'sync.resolve',
    'accounts.reopen_period'
  );

DELETE FROM role_permissions
WHERE role_id = (SELECT id FROM roles WHERE name = 'POS User');

INSERT INTO role_permissions (role_id, permission_key)
SELECT r.id, v.permission_key
FROM roles r
CROSS JOIN (
  VALUES
    ('customers.view'),
    ('store_sales.view'),
    ('store_sales.create'),
    ('store_sales.print'),
    ('pos.open_shift'),
    ('pos.close_shift'),
    ('pos.cash_movement')
) AS v(permission_key)
WHERE r.name = 'POS User';

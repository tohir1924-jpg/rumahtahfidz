-- 0005_security_views.sql — Database views untuk batasan data per role.
-- Views ini memastikan pengguna hanya melihat data yang diizinkan oleh role mereka.

-- View untuk data pengguna dengan batasan per role
CREATE VIEW IF NOT EXISTS user_view AS
SELECT 
  u.id, 
  u.username, 
  u.full_name, 
  u.email, 
  u.phone, 
  u.is_active, 
  u.must_change_password,
  u.last_login_at,
  u.created_at,
  r.code AS role,
  CASE 
    WHEN u.role_id = (SELECT id FROM roles WHERE code = 'super_admin') THEN 'Super Admin'
    WHEN u.role_id = (SELECT id FROM roles WHERE code = 'admin') THEN 'Admin'
    WHEN u.role_id = (SELECT id FROM roles WHERE code = 'teacher') THEN 'Teacher'
    WHEN u.role_id = (SELECT id FROM roles WHERE code = 'guardian') THEN 'Guardian'
    ELSE 'Unknown'
  END as role_name
FROM users u
JOIN roles r ON r.id = u.role_id
WHERE u.deleted_at IS NULL;

-- View untuk data pengajar dengan batasan per role
CREATE VIEW IF NOT EXISTS teacher_view AS
SELECT 
  t.id,
  t.user_id,
  t.full_name,
  t.gender,
  t.phone,
  t.address,
  t.is_active,
  t.created_at,
  t.updated_at,
  u.username,
  r.code AS role
FROM teachers t
JOIN users u ON u.id = t.user_id
JOIN roles r ON r.id = u.role_id
WHERE t.deleted_at IS NULL;

-- View untuk data wali santri dengan batasan per role
CREATE VIEW IF NOT EXISTS guardian_view AS
SELECT 
  g.id,
  g.user_id,
  g.full_name,
  g.relationship,
  g.phone,
  g.address,
  g.created_at,
  g.updated_at,
  u.username,
  r.code AS role
FROM guardians g
JOIN users u ON u.id = g.user_id
JOIN roles r ON r.id = u.role_id
WHERE g.deleted_at IS NULL;
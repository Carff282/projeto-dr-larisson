-- O papel da conta precisa ser informado em toda inserção. Antes o padrão era 'clinic_staff',
-- que criava em silêncio uma conta que nunca consegue entrar no painel.
ALTER TABLE clinic_accounts ALTER COLUMN professional_role DROP DEFAULT;

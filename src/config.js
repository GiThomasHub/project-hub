// Öffentliche Konfiguration. Der Publishable Key ist für den Browser bestimmt (Schutz durch RLS).
// NIE einen Secret-/service_role-Key hier eintragen.
export const CONFIG = {
  SUPABASE_URL: 'https://YOUR-PROJECT-REF.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_REPLACE_ME',
  APP_NAME: 'Project Hub',
};
export const isConfigured = () => !/YOUR-PROJECT-REF|REPLACE_ME/.test(CONFIG.SUPABASE_URL + CONFIG.SUPABASE_PUBLISHABLE_KEY);

// Conexión con Supabase (usuarios y configuración de los agentes).
// La «anon key» es pública por diseño: la seguridad la ponen las reglas (RLS) de la tabla.
// NUNCA pongas aquí la «service_role key»: esa solo va en los secretos de GitHub.
window.AGENTES_CONFIG = {
  supabaseUrl: "",      // p. ej. "https://abcdefghijkl.supabase.co"
  supabaseAnonKey: "",  // la clave «anon public» del proyecto
};

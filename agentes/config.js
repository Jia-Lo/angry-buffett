// Conexión con Supabase (usuarios y configuración de los agentes).
// La «anon key» es pública por diseño: la seguridad la ponen las reglas (RLS) de la tabla.
// NUNCA pongas aquí la «service_role key»: esa solo va en los secretos de GitHub.
window.AGENTES_CONFIG = {
  supabaseUrl: "https://ybmygigaghkfqwpqjozc.supabase.co",
  supabaseAnonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlibXlnaWdhZ2hrZnF3cHFqb3pjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc4NDU4NTYsImV4cCI6MjExMzQyMTg1Nn0.8A9w0TNmbkOSAa87B_NC0eWsA6-vM8ZwKkLWVymEnkg",
};

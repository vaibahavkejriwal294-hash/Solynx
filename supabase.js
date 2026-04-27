
    
      import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

      const SUPABASE_URL = "https://cxvsitlnnkbrzupudqvn.supabase.co";
      const SUPABASE_KEY =
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN4dnNpdGxubmticnp1cHVkcXZuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjA1MjI2NjYsImV4cCI6MjA3NjA5ODY2Nn0.6asM4CUMgRWaYRbLq0wmDpmnp9-2wlZEuA8vMvK4C9s";
      const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: {
          persistSession: true,
          storage: window.localStorage,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      });
   // Authentication and User Management
      let currentUser = null;

      // Check for existing session on page load
      async function checkExistingSession() {
        try {
          const {
            data: { session },
          } = await supabase.auth.getSession();
          if (session.user) {
            currentUser = session.user;
            document.getElementById("current-username").textContent =
              session.user.email;
            document.getElementById("login-screen").classList.add("hidden");
            await loadSavedLocations();
            await loadUserPreferences();
            return true;
          }

          //Supabase register code
          const { data, error } = await supabase.auth.signUp({
            email,
            password,
          });
          if (error) {
            showError(error.message);
            console.error(error);
          }
        });

      // Login Form Handler
      document
        .getElementById("login-form")
        .addEventListener("submit", async (e) => {
          e.preventDefault();
          hideError();

          const email = document.getElementById("login-username").value.trim();
          const password = document.getElementById("login-password").value;

          //supabase login code
          const { data, error } = await supabase.auth.signInWithPassword({
            email,
            password,
          });
          if (error) {
            showError(error.message);
            console.error(error);
          } else {
            document.getElementById("current-username").textContent = email;
            document.getElementById("login-screen").classList.add("hidden");
            await saveSession(email);
            await loadSavedLocations();
            await loadUserPreferences();
          }
        });

      // Logout Handler
      document
        .getElementById("logout-btn")
        .addEventListener("click", async () => {
          //supabase logout code
          const { error } = await supabase.auth.signOut();

          await clearSession();
          currentUser = null;
          document.getElementById("login-screen").classList.remove("hidden");
          document.getElementById("login-username").value = "";
          document.getElementById("login-password").value = "";
          document.getElementById("saved-locations-list").innerHTML = "";
          document.getElementById("estimate").innerHTML = "";
          if (currentMarker) map.removeLayer(currentMarker);
          if (radiusCircle) map.removeLayer(radiusCircle);
          buildingsLayer.clearLayers();
        });

      // Save Location Handler
      document
        .getElementById("save-location-btn")
        .addEventListener("click", async () => {
          if (!currentUser) {
            alert("Please login first");
            return;
          }

          if (!selectedLocation) {
            alert("Please select a location first");
            return;
          }

          const locationName = prompt("Enter a name for this location:");
          if (!locationName) return;

          try {
            // const locationId = `location:${currentUser}:${Date.now()}`;
            const locationData = {
              user_id: currentUser.id,
              name: locationName,
              lat: selectedLocation.lat,
              lng: selectedLocation.lng,
              radius: parseInt(document.getElementById("radius").value),
              // areaType: document.getElementById('area-type').value,
              address: document.getElementById("location-search").value,
              // savedAt: new Date().toISOString()
            };
            //supabase location saver code
            const { data, error } = await supabase
              .from("locations")
              .insert([
                locationData,
              ])
              .select();

            if(error){
                console.log(error)
            }
            // await storage.set(locationId, JSON.stringify(locationData));
            alert("Location saved successfully!");
            // await loadSavedLocations();
          } catch (error) {
            alert("Failed to save location. Please try again.");
            console.error("Save location error:", error);
          }
        });

      // Load Saved Locations
      async function loadSavedLocations() {
        if (!currentUser) return;

        try {
          //supabase db fetch code
          let { data, error } = await supabase
          .from('locations')
          .select('*')
          .eq('user_id', currentUser.id)

          console.log(data)
          
          const result = await storage.list(`location:${currentUser}:`);

          if (!result || !result.keys || result.keys.length === 0) {
            document.getElementById("saved-locations-list").innerHTML =
              '<p style="color: #666; font-size: 13px;">No saved locations yet</p>';
            return;
          }

          const locations = [];
          for (const key of result.keys) {
            try {
              const locationResult = await storage.get(key);
              if (locationResult && locationResult.value) {
                const locationData = JSON.parse(locationResult.value);
                locations.push({ key, ...locationData });
              }
            } catch (error) {
              console.error("Error loading location:", error);
            }
          }

          locations.sort((a, b) => new Date(b.savedAt) - new Date(a.savedAt));

          const html = locations
            .map(
              (loc) => `
                    <div class="saved-location-item" data-key="${
                      loc.key
                    }" data-lat="${loc.lat}" data-lng="${
                loc.lng
              }" data-radius="${loc.radius}" data-type="${
                loc.areaType
              }" data-address="${loc.address || ""}">
                        <button class="delete-location" data-key="${
                          loc.key
                        }">×</button>
                        <div class="saved-location-name">${loc.name}</div>
                        <div class="saved-location-details">${
                          loc.address || "Unknown address"
                        }</div>
                        <div class="saved-location-details" style="margin-top: 4px;">Radius: ${
                          loc.radius
                        }m • ${
                loc.areaType === "building" ? "Buildings" : "Grassland"
              }</div>
                    </div>
                `
            )
            .join("");

// Supabase Configuration
const SUPABASE_URL = "https://iuirftbseusyuvemgrxg.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Iml1aXJmdGJzZXVzeXV2ZW1ncnhnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcxMTM1MjcsImV4cCI6MjA5MjY4OTUyN30.DRmoMpvQ8VnhdFnpTbt2w9L1RpzVaTD3HDdvVDs6EzU";

// Initialize Supabase client using the UMD bundle (loaded via script tag before this file)
// The UMD bundle exposes window.supabase with a createClient function
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
        persistSession: true,
        storage: window.localStorage,
        autoRefreshToken: true,
        detectSessionInUrl: true,
    },
});

// Storage adapter using Supabase
const storage = {
    data: {},

    async get(key) {
        // This is a placeholder for backward compatibility with chatbot
        // The chatbot still uses localStorage (as per requirements)
        try {
            const value = localStorage.getItem(key);
            return value ? Promise.resolve({ key, value }) : Promise.reject(new Error('Not found'));
        } catch (e) {
            return this.data[key] ? Promise.resolve({ key, value: this.data[key] }) : Promise.reject(new Error('Not found'));
        }
    },

    async set(key, value) {
        // This is a placeholder for backward compatibility with chatbot
        try {
            localStorage.setItem(key, value);
            return Promise.resolve({ key, value });
        } catch (e) {
            this.data[key] = value;
            return Promise.resolve({ key, value });
        }
    },

    async delete(key) {
        try {
            localStorage.removeItem(key);
        } catch (e) {
            delete this.data[key];
        }
        return Promise.resolve({ key, deleted: true });
    },

    async list(prefix) {
        try {
            const keys = [];
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (!prefix || key.startsWith(prefix)) keys.push(key);
            }
            return Promise.resolve({ keys, prefix });
        } catch (e) {
            const keys = Object.keys(this.data).filter(k => !prefix || k.startsWith(prefix));
            return Promise.resolve({ keys, prefix });
        }
    }
};

let currentUser = null;
let selectedLocation = null;
let map, buildingsLayer, currentMarker, radiusCircle, mapTileLayer;
let currentEstimates = null;
let radarAnimation = null;
let buildingData = []; // Store individual building data
let manualSelectionMode = false; // Toggle for manual selection mode
let isCalculating = false; // Prevent multiple simultaneous calculations
let mapClickTimeout = null; // Debounce map clicks

// Function to get greeting based on time of day
function getGreeting() {
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 12) {
        return 'Good morning';
    } else if (hour >= 12 && hour < 17) {
        return 'Good afternoon';
    } else if (hour >= 17 && hour < 21) {
        return 'Good evening';
    } else {
        return 'Welcome to Solynx';
    }
}

// Function to display username with greeting
function displayUsernameWithGreeting(username) {
    const greeting = getGreeting();
    // Extract username (not email) - if it contains @, it's an email, so use a fallback
    let displayName = username;
    if (username && username.includes('@')) {
        // If username is an email, try to extract a name or use a default
        displayName = username.split('@')[0] || 'User';
    }
    document.getElementById('current-username').textContent = `${greeting}, ${displayName}`;
}

// Updated Constants - Changed to 10 years
const COST_PER_SQM = 10350;
const WATTS_PER_SQM = 150;
const AVG_SUN_HOURS_PER_DAY = 5;
const AVG_HOUSEHOLD_CONSUMPTION_KWHR_PER_DAY = 15;
const GRID_ELECTRICITY_RATE_PER_KWHR = 6.5;
const SOLAR_MAINTENANCE_COST_PER_YEAR = 10000;
const SOLAR_PANEL_LIFETIME_YEARS = 25;
const ANALYSIS_PERIOD_YEARS = 10; // Changed to 10 years

// Initialize map
function initMap() {
    map = L.map('map').setView([20.5937, 78.9629], 5);

    // Map base layers
    const osmLight = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors',
        maxZoom: 19
    });
    const osmDark = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
        attribution: '© OpenStreetMap contributors © CARTO',
        subdomains: 'abcd',
        maxZoom: 20
    });
    const satelliteLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        attribution: '© Esri, Maxar, Earthstar Geographics',
        maxZoom: 19
    });

    // Set default based on page theme
    const isLight = document.body.classList.contains('light-mode');
    mapTileLayer = isLight ? osmLight : osmDark;
    mapTileLayer.addTo(map);

    buildingsLayer = L.layerGroup().addTo(map);

    // Layer control for switching base maps (Street / Dark / Satellite)
    L.control.layers({
        'Street Map': osmLight,
        'Dark Map': osmDark,
        'Satellite': satelliteLayer
    }, null, { position: 'topright' }).addTo(map);

    map.on('baselayerchange', (e) => { mapTileLayer = e.layer; });

    map.on('click', (e) => {
        if (document.getElementById('map-click-mode').checked) {
            // Debounce map clicks to prevent rapid successive clicks
            if (mapClickTimeout) {
                clearTimeout(mapClickTimeout);
            }

            mapClickTimeout = setTimeout(() => {
                const lat = e.latlng.lat;
                const lng = e.latlng.lng;
                selectedLocation = { lat, lng };
                updateMarkerAndRadius(lat, lng);
                reverseGeocode(lat, lng);
                // Clear previous calculation data when location changes
                if (buildingsLayer) {
                    buildingsLayer.clearLayers();
                }
                buildingData = [];
                document.getElementById('estimate').innerHTML = '';
                currentEstimates = null;
            }, 300);
        }
    });
}

// Radiating Circles Loading Animation - starts from marker location
function startLoadingAnimation() {
    stopLoadingAnimation();

    if (!selectedLocation || !currentMarker) {
        // Fallback to center if no marker
        const mapContainer = document.getElementById('map');
        const loadingContainer = document.createElement('div');
        loadingContainer.className = 'loading-container';
        loadingContainer.id = 'loading-animation';
        loadingContainer.style.position = 'absolute';
        loadingContainer.style.top = '50%';
        loadingContainer.style.left = '50%';
        loadingContainer.style.transform = 'translate(-50%, -50%)';

        const spinner = document.createElement('div');
        spinner.className = 'loading-spinner';

        for (let i = 0; i < 5; i++) {
            const circle = document.createElement('div');
            circle.className = 'loading-circle';
            spinner.appendChild(circle);
        }

        const text = document.createElement('div');
        text.className = 'loading-text';
        text.textContent = 'Analyzing...';

        loadingContainer.appendChild(spinner);
        loadingContainer.appendChild(text);
        mapContainer.appendChild(loadingContainer);

        radarAnimation = loadingContainer;
        return;
    }

    // Get marker position in pixels
    const markerPoint = map.latLngToContainerPoint([selectedLocation.lat, selectedLocation.lng]);
    const mapContainer = document.getElementById('map');
    const mapRect = mapContainer.getBoundingClientRect();

    const loadingContainer = document.createElement('div');
    loadingContainer.className = 'loading-container';
    loadingContainer.id = 'loading-animation';
    loadingContainer.style.position = 'absolute';
    loadingContainer.style.top = markerPoint.y + 'px';
    loadingContainer.style.left = markerPoint.x + 'px';
    loadingContainer.style.transform = 'translate(-50%, -50%)';
    loadingContainer.style.pointerEvents = 'none';
    loadingContainer.style.zIndex = '1000';

    const spinner = document.createElement('div');
    spinner.className = 'loading-spinner';

    // Create 5 radiating circles
    for (let i = 0; i < 5; i++) {
        const circle = document.createElement('div');
        circle.className = 'loading-circle';
        spinner.appendChild(circle);
    }

    const text = document.createElement('div');
    text.className = 'loading-text';
    text.textContent = 'Analyzing...';

    loadingContainer.appendChild(spinner);
    loadingContainer.appendChild(text);
    mapContainer.appendChild(loadingContainer);

    radarAnimation = loadingContainer;

    // Update position on map move/zoom
    const updatePosition = () => {
        if (radarAnimation && selectedLocation) {
            const newPoint = map.latLngToContainerPoint([selectedLocation.lat, selectedLocation.lng]);
            loadingContainer.style.top = newPoint.y + 'px';
            loadingContainer.style.left = newPoint.x + 'px';
        }
    };

    map.on('move', updatePosition);
    map.on('zoom', updatePosition);
}

function stopLoadingAnimation() {
    if (radarAnimation) {
        radarAnimation.remove();
        radarAnimation = null;
    }
}

// Authentication
async function checkSession() {
    try {
        const { data, error } = await sb.auth.getSession();
        if (error || !data.session) return false;

        const user = data.session.user;

        // Try to get username from user_profiles; if table missing or query fails,
        // fall back to using the email or user metadata so session still works.
        let currentUsername = null;
        try {
            const { data: profile, error: profileError } = await sb
                .from('user_profiles')
                .select('username')
                .eq('id', user.id)
                .single();

            if (!profileError && profile && profile.username) {
                currentUsername = profile.username;
            }
        } catch (pe) {
            console.warn('Could not read user_profiles:', pe.message || pe);
        }

        if (!currentUsername) {
            // Prefer username from metadata, fallback to email prefix, then user ID
            currentUsername = (user.user_metadata && user.user_metadata.username) ||
                (user.email ? user.email.split('@')[0] : null) ||
                user.id.substring(0, 8);
        }

        currentUser = currentUsername;
        displayUsernameWithGreeting(currentUser);
        document.getElementById('login-screen').classList.add('hidden');
        loadSavedLocations();
        return true;
    } catch (e) {
        console.error('Session check error:', e);
        return false;
    }
}

document.querySelectorAll('.login-tab').forEach(tab => {
    tab.addEventListener('click', () => {
        document.querySelectorAll('.login-tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.login-form').forEach(f => f.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById(tab.dataset.tab === 'login' ? 'login-form' : 'register-form').classList.add('active');
        document.getElementById('error-message').classList.remove('show');
    });
});

document.getElementById('register-form').addEventListener('submit', async (e) => {
    e.preventDefault();

    // Get form values
    const email = document.getElementById('register-email').value.trim();
    const username = document.getElementById('register-username').value.trim();
    const password = document.getElementById('register-password').value;
    const confirm = document.getElementById('register-password-confirm').value;

    // Basic validation
    if (!email || !email.includes('@')) {
        return showError('Please enter a valid email');
    }
    if (!username || username.length < 3) {
        return showError('Username must be at least 3 characters');
    }
    if (password.length < 6) {
        return showError('Password must be at least 6 characters');
    }
    if (password !== confirm) {
        return showError('Passwords do not match');
    }

    // Get button and set loading state
    const registerButton = e.target.querySelector('button[type="submit"]');
    const originalButtonText = registerButton.textContent;
    registerButton.disabled = true;
    registerButton.classList.add('loading');
    registerButton.textContent = '';

    // Helper to reset button
    const resetButton = () => {
        registerButton.disabled = false;
        registerButton.classList.remove('loading');
        registerButton.textContent = originalButtonText;
    };

    try {
        // Attempt registration with Supabase Auth
        const { data: authData, error: authError } = await sb.auth.signUp({
            email: email,
            password: password,
            options: {
                data: { username: username },
                emailRedirectTo: `${location.origin}${location.pathname.replace(/[^/]*$/, '')}email-verified.html`
            }
        });

        // Try to create user profile if auth succeeded
        if (authData && authData.user) {
            try {
                await sb
                    .from('user_profiles')
                    .insert([{
                        id: authData.user.id,
                        username: username,
                        email: email,
                        created_at: new Date().toISOString()
                    }]);
            } catch (profileErr) {
                // Log but don't fail - profile creation is secondary
                console.warn('Profile creation error:', profileErr);
            }
        }

        // Always show universal message regardless of success/error
        //showError('Please wait for verification email. If you do not receive an email, there has been an error or an account already exists with this email id.', 'success');

        // Reset button and switch to login tab
        setTimeout(() => {
            resetButton();
            document.querySelector('[data-tab="login"]').click();
            document.getElementById('login-email').value = email;
        }, 2000);

    } catch (error) {
        // Even on error, show the same universal message
        resetButton();
        showError('Please wait for verification email. If you do not receive an email, there has been an error or an account already exists with this email id.', 'success');

        setTimeout(() => {
            document.querySelector('[data-tab="login"]').click();
            document.getElementById('login-email').value = email;
        }, 2000);

        console.error('Registration error:', error);
    }
});

document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;

    const loginButton = e.target.querySelector('button[type="submit"]');
    const originalButtonText = loginButton.textContent;
    loginButton.disabled = true;
    loginButton.classList.add('loading');
    loginButton.textContent = '';

    try {
        const { data, error } = await sb.auth.signInWithPassword({
            email,
            password
        });

        if (error) throw error;

        // Try to read username from user_profiles; fallback to email or metadata if missing
        try {
            const { data: profile, error: profileError } = await sb
                .from('user_profiles')
                .select('username')
                .eq('id', data.user.id)
                .single();

            if (!profileError && profile && profile.username) {
                currentUser = profile.username;
            } else {
                // Prefer username from metadata, fallback to email prefix, then user ID
                currentUser = (data.user.user_metadata && data.user.user_metadata.username) ||
                    (data.user.email ? data.user.email.split('@')[0] : null) ||
                    data.user.id.substring(0, 8);
            }
        } catch (pe) {
            console.warn('Could not fetch user_profiles during login:', pe.message || pe);
            // Prefer username from metadata, fallback to email prefix, then user ID
            currentUser = (data.user.user_metadata && data.user.user_metadata.username) ||
                (data.user.email ? data.user.email.split('@')[0] : null) ||
                data.user.id.substring(0, 8);
        }
        displayUsernameWithGreeting(currentUser);
        document.getElementById('login-screen').classList.add('hidden');
        loadSavedLocations();
    } catch (e) {
        showError('Invalid email or password: ' + e.message);
    } finally {
        loginButton.disabled = false;
        loginButton.classList.remove('loading');
        loginButton.textContent = originalButtonText;
    }
});

document.getElementById('logout-btn').addEventListener('click', async () => {
    try {
        const { error } = await sb.auth.signOut();
        if (error) throw error;

        currentUser = null;
        stopLoadingAnimation();
        document.getElementById('login-screen').classList.remove('hidden');
        document.getElementById('saved-locations-list').innerHTML = '';
        document.getElementById('estimate').innerHTML = '';
        if (currentMarker) map.removeLayer(currentMarker);
        if (radiusCircle) map.removeLayer(radiusCircle);
        buildingsLayer.clearLayers();
        showError('Logged out successfully', 'success');
    } catch (e) {
        showError('Logout failed: ' + e.message);
    }
});

function showError(msg, type = 'error') {
    const el = document.getElementById('error-message');
    el.textContent = msg;
    el.style.background = type === 'success' ? '#d4edda' : '#fee';
    el.style.color = type === 'success' ? '#155724' : '#c00';
    el.classList.add('show');
}

// Location functions
document.getElementById('get-location').addEventListener('click', () => {
    if (navigator.geolocation) {
        // Show loading indicator
        const button = document.getElementById('get-location');
        const originalText = button.innerHTML;
        button.disabled = true;
        button.innerHTML = 'Getting location...';

        // Use high accuracy options for better location precision
        const options = {
            enableHighAccuracy: true,  // Use GPS if available for better accuracy
            timeout: 10000,            // 10 second timeout
            maximumAge: 0              // Don't use cached location, get fresh one
        };

        navigator.geolocation.getCurrentPosition(
            (position) => {
                const lat = position.coords.latitude;
                const lng = position.coords.longitude;
                const accuracy = position.coords.accuracy; // Accuracy in meters

                // Check if accuracy is reasonable (within 100 meters)
                if (accuracy > 100) {
                    console.warn('Location accuracy is low:', accuracy, 'meters');
                    // Still use it but warn user
                }

                selectedLocation = { lat, lng };
                map.setView([lat, lng], 16);
                updateMarkerAndRadius(lat, lng);
                reverseGeocode(lat, lng);

                // Clear previous calculation data when location changes
                if (buildingsLayer) {
                    buildingsLayer.clearLayers();
                }
                buildingData = [];
                document.getElementById('estimate').innerHTML = '';
                currentEstimates = null;

                // Reset button
                button.disabled = false;
                button.innerHTML = originalText;
            },
            (error) => {
                console.error('Geolocation error:', error);
                let errorMsg = 'Unable to get your location. ';
                switch (error.code) {
                    case error.PERMISSION_DENIED:
                        errorMsg += 'Please allow location access in your browser settings.';
                        break;
                    case error.POSITION_UNAVAILABLE:
                        errorMsg += 'Location information is unavailable.';
                        break;
                    case error.TIMEOUT:
                        errorMsg += 'Location request timed out. Please try again.';
                        break;
                    default:
                        errorMsg += 'An unknown error occurred.';
                        break;
                }
                alert(errorMsg);

                // Reset button
                button.disabled = false;
                button.innerHTML = originalText;
            },
            options
        );
    } else {
        alert('Geolocation is not supported by your browser');
    }
});

let searchTimeout;
document.getElementById('location-search').addEventListener('input', (e) => {
    clearTimeout(searchTimeout);
    const query = e.target.value.trim();

    if (query.length < 3) {
        document.getElementById('suggestions').style.display = 'none';
        return;
    }

    searchTimeout = setTimeout(() => {
        fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=5`)
            .then(r => r.json())
            .then(data => {
                if (data.length === 0) {
                    document.getElementById('suggestions').style.display = 'none';
                    return;
                }

                const html = data.map(item => `
                            <div class="suggestion-item" data-lat="${item.lat}" data-lon="${item.lon}" data-name="${item.display_name}">
                                <strong>${item.name || 'Unknown'}</strong><br>
                                <small>${item.display_name}</small>
                            </div>
                        `).join('');

                document.getElementById('suggestions').innerHTML = html;
                document.getElementById('suggestions').style.display = 'block';

                document.querySelectorAll('.suggestion-item').forEach(item => {
                    item.addEventListener('click', () => {
                        const lat = parseFloat(item.dataset.lat);
                        const lon = parseFloat(item.dataset.lon);
                        selectedLocation = { lat, lng: lon };
                        document.getElementById('location-search').value = item.dataset.name;
                        document.getElementById('suggestions').style.display = 'none';
                        map.setView([lat, lon], 16);
                        updateMarkerAndRadius(lat, lon);
                    });
                });
            });
    }, 300);
});

function reverseGeocode(lat, lng) {
    fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`)
        .then(r => r.json())
        .then(data => {
            document.getElementById('location-search').value = data.display_name;
        });
}

function updateMarkerAndRadius(lat, lng) {
    const radius = parseInt(document.getElementById('radius').value);

    if (currentMarker) map.removeLayer(currentMarker);
    if (radiusCircle) map.removeLayer(radiusCircle);

    // Clean, modern marker design
    const markerIcon = L.divIcon({
        className: 'custom-marker',
        html: `
                    <div style="position: relative; width: 40px; height: 40px;">
                        <div style="position: absolute; top: 0; left: 50%; transform: translateX(-50%); width: 40px; height: 40px; background: linear-gradient(135deg, var(--accent), var(--accent-light)); border-radius: 50%; box-shadow: 0 4px 12px rgba(245, 158, 11, 0.4); display: flex; align-items: center; justify-content: center;">
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                                <circle cx="12" cy="12" r="5"></circle>
                                <line x1="12" y1="1" x2="12" y2="3"></line>
                                <line x1="12" y1="21" x2="12" y2="23"></line>
                                <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>
                                <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
                                <line x1="1" y1="12" x2="3" y2="12"></line>
                                <line x1="21" y1="12" x2="23" y2="12"></line>
                                <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>
                                <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
                            </svg>
                        </div>
                        <div style="position: absolute; top: 35px; left: 50%; transform: translateX(-50%); width: 0; height: 0; border-left: 8px solid transparent; border-right: 8px solid transparent; border-top: 12px solid var(--accent); filter: drop-shadow(0 2px 4px rgba(0,0,0,0.2));"></div>
                    </div>
                `,
        iconSize: [40, 52],
        iconAnchor: [20, 52]
    });

    currentMarker = L.marker([lat, lng], { icon: markerIcon }).addTo(map);
    radiusCircle = L.circle([lat, lng], {
        color: 'var(--accent)',
        fillColor: 'var(--accent)',
        fillOpacity: 0.1,
        radius: radius,
        weight: 2
    }).addTo(map);
}

document.getElementById('radius').addEventListener('change', () => {
    if (selectedLocation) {
        updateMarkerAndRadius(selectedLocation.lat, selectedLocation.lng);
    }
});

// Save location
document.getElementById('save-location-btn').addEventListener('click', async () => {
    if (!currentUser) return showError('Please login first');
    if (!selectedLocation) return showError('Please select a location first');

    const defaultAddress = document.getElementById('location-search').value.split(',')[0] || 'My Location';
    const name = window.prompt('Enter a name for this location:', defaultAddress);
    if (!name) return;

    try {
        // Get current user ID from Supabase auth
        const { data: { user } } = await sb.auth.getUser();
        if (!user) throw new Error('Not authenticated');

        const { error } = await sb
            .from('saved_locations')
            .insert([
                {
                    user_id: user.id,
                    name: name,
                    latitude: selectedLocation.lat,
                    longitude: selectedLocation.lng,
                    radius: parseInt(document.getElementById('radius').value),
                    area_type: document.getElementById('area-type').value,
                    address: document.getElementById('location-search').value,
                    created_at: new Date().toISOString()
                }
            ]);

        if (error) throw error;

        showError('Location saved successfully!', 'success');
        loadSavedLocations();
    } catch (e) {
        showError('Failed to save location: ' + e.message);
    }
});

async function loadSavedLocations() {
    if (!currentUser) return;

    try {
        // Get current user ID from Supabase auth
        const { data: { user } } = await sb.auth.getUser();
        if (!user) throw new Error('Not authenticated');

        const { data: locations, error } = await sb
            .from('saved_locations')
            .select('*')
            .eq('user_id', user.id)
            .order('created_at', { ascending: false });

        if (error) throw error;

        if (!locations || locations.length === 0) {
            document.getElementById('saved-locations-list').innerHTML = '<p style="color: #666;">No saved locations</p>';
            return;
        }

        // Transform data to match original format
        const locationsData = locations.map(loc => ({
            id: loc.id,
            name: loc.name,
            lat: loc.latitude,
            lng: loc.longitude,
            radius: loc.radius,
            areaType: loc.area_type,
            address: loc.address,
            savedAt: loc.created_at
        }));

        const html = locationsData.map(loc => `
                    <div class="saved-location-item" data-id="${loc.id}">
                        <button class="delete-location" onclick="deleteLocation(${loc.id})">Ã—</button>
                        <strong>${loc.name}</strong><br>
                        <small>${loc.address}</small><br>
                        <small>Radius: ${loc.radius}m â€¢ ${loc.areaType === 'building' ? 'Buildings' : 'Grassland'}</small>
                    </div>
                `).join('');

        document.getElementById('saved-locations-list').innerHTML = html;

        document.querySelectorAll('.saved-location-item').forEach(item => {
            item.addEventListener('click', (e) => {
                if (e.target.classList.contains('delete-location')) return;

                const loc = locationsData.find(l => l.id == item.dataset.id);
                if (loc) {
                    selectedLocation = { lat: loc.lat, lng: loc.lng };
                    document.getElementById('location-search').value = loc.address;
                    document.getElementById('radius').value = loc.radius;
                    document.getElementById('area-type').value = loc.areaType;
                    map.setView([loc.lat, loc.lng], 16);
                    updateMarkerAndRadius(loc.lat, loc.lng);
                    
                    // Automatically calculate estimates for the loaded location
                    setTimeout(() => {
                        document.getElementById('calculate-btn').click();
                    }, 500);
                }
            });
        });
    } catch (e) {
        console.error('Error loading locations:', e);
        document.getElementById('saved-locations-list').innerHTML = '<p style="color: #c00;">Error loading locations: ' + e.message + '</p>';
    }
}

async function deleteLocation(locationId) {
    if (!confirm('Delete this location?')) return;
    try {
        const { error } = await sb
            .from('saved_locations')
            .delete()
            .eq('id', locationId);

        if (error) throw error;

        showError('Location deleted successfully', 'success');
        loadSavedLocations();
    } catch (e) {
        showError('Failed to delete location: ' + e.message);
    }
}

// Manual selection mode toggle
document.getElementById('manual-selection-mode')?.addEventListener('change', (e) => {
    manualSelectionMode = e.target.checked;

    // Show/hide deselect all button
    const deselectAllBtn = document.getElementById('deselect-all-btn');
    if (deselectAllBtn) {
        deselectAllBtn.style.display = manualSelectionMode ? 'block' : 'none';
    }

    // Update cursor style on map
    if (manualSelectionMode && map) {
        map.getContainer().style.cursor = 'pointer';
    } else if (map) {
        map.getContainer().style.cursor = '';
    }
});

// Deselect all button
document.getElementById('deselect-all-btn')?.addEventListener('click', () => {
    deselectAllBuildings();
});

// Hide manual selection group when area type changes
document.getElementById('area-type')?.addEventListener('change', (e) => {
    const manualSelectionGroup = document.getElementById('manual-selection-group');
    if (manualSelectionGroup) {
        manualSelectionGroup.style.display = e.target.value === 'building' && buildingData.length > 0 ? 'block' : 'none';
    }
    if (e.target.value !== 'building') {
        manualSelectionMode = false;
        const manualSelectionCheckbox = document.getElementById('manual-selection-mode');
        if (manualSelectionCheckbox) {
            manualSelectionCheckbox.checked = false;
        }
    }
});

// Calculate
document.getElementById('calculate-btn').addEventListener('click', () => {
    if (!selectedLocation) {
        alert('Please select a location first');
        return;
    }

    // Prevent multiple simultaneous calculations
    if (isCalculating) {
        console.log('Calculation already in progress, please wait...');
        return;
    }

    const radius = parseInt(document.getElementById('radius').value);
    const areaType = document.getElementById('area-type').value;

    // Clear previous data before new calculation
    if (buildingsLayer) {
        buildingsLayer.clearLayers();
    }
    buildingData = [];
    document.getElementById('estimate').innerHTML = '';
    currentEstimates = null;

    // Reset manual selection mode when recalculating
    manualSelectionMode = false;
    const manualSelectionCheckbox = document.getElementById('manual-selection-mode');
    if (manualSelectionCheckbox) {
        manualSelectionCheckbox.checked = false;
    }

    isCalculating = true;
    startLoadingAnimation();

    if (areaType === 'building') {
        loadBuildings(selectedLocation.lat, selectedLocation.lng, radius);
    } else {
        loadGrassland(selectedLocation.lat, selectedLocation.lng, radius);
    }
});

function recalculateEstimates() {
    let totalArea = 0;
    let totalUnshadedArea = 0;
    let selectedCount = 0;

    buildingData.forEach(building => {
        if (building.selected) {
            totalArea += building.area;
            totalUnshadedArea += building.unshadedArea;
            selectedCount++;
        }
    });

    displayEstimates(totalArea, totalUnshadedArea, currentEstimates?.radius || 1000, 'Roof', selectedCount);
}

function deselectAllBuildings() {
    buildingData.forEach(building => {
        building.selected = false;
        building.layer.setStyle({
            color: '#9CA3AF',
            fillColor: '#9CA3AF',
            fillOpacity: 0.2,
            weight: 1
        });
    });
    recalculateEstimates();
}

// === Overture Maps PMTiles Building Detection ===
const OVERTURE_PMTILES_URL = 'https://overturemaps-tiles-us-west-2-beta.s3.amazonaws.com/2024-07-22/buildings.pmtiles';
const BUILDING_TILE_ZOOM = 14;
let overtureSource = null;

function getOvertureSource() {
    if (!overtureSource && typeof pmtiles !== 'undefined') {
        overtureSource = new pmtiles.PMTiles(OVERTURE_PMTILES_URL);
    }
    return overtureSource;
}

// Tile coordinate helpers
function lng2tileX(lng, z) { return Math.floor((lng + 180) / 360 * (1 << z)); }
function lat2tileY(lat, z) {
    const r = lat * Math.PI / 180;
    return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * (1 << z));
}
function getTilesForRadius(lat, lng, radiusM, z) {
    const latOff = radiusM / 111320;
    const lngOff = radiusM / (111320 * Math.cos(lat * Math.PI / 180));
    const x1 = lng2tileX(lng - lngOff, z), x2 = lng2tileX(lng + lngOff, z);
    const y1 = lat2tileY(lat + latOff, z), y2 = lat2tileY(lat - latOff, z);
    const tiles = [];
    for (let x = x1; x <= x2; x++)
        for (let y = y1; y <= y2; y++)
            tiles.push({ z, x, y });
    return tiles;
}
function tileCoordToLngLat(px, py, extent, tx, ty, tz) {
    const n = 1 << tz;
    const lng = (tx + px / extent) / n * 360 - 180;
    const latRad = Math.atan(Math.sinh(Math.PI * (1 - 2 * (ty + py / extent) / n)));
    return [lng, latRad * 180 / Math.PI];
}
function zigzag(n) { return (n >> 1) ^ -(n & 1); }

// === Minimal MVT Tile Decoder (using Pbf library) ===
function readMVTTile(tag, tile, pbf) {
    if (tag === 3) { const layer = { features: [], extent: 4096 }; pbf.readMessage(readMVTLayer, layer); tile.layers.push(layer); }
}
function readMVTLayer(tag, layer, pbf) {
    if (tag === 2) { const f = { type: 0, geom: [] }; pbf.readMessage(readMVTFeature, f); layer.features.push(f); }
    else if (tag === 5) layer.extent = pbf.readVarint();
}
function readMVTFeature(tag, f, pbf) {
    if (tag === 3) f.type = pbf.readVarint();
    else if (tag === 4) f.geom = pbf.readPackedVarint();
}
function decodePolygonCoords(geom, extent, tx, ty, tz) {
    const rings = []; let ring = [], cx = 0, cy = 0, i = 0;
    while (i < geom.length) {
        const cmd = geom[i++], id = cmd & 0x7, count = cmd >> 3;
        if (id === 1) { if (ring.length > 0) rings.push(ring); ring = [];
            for (let j = 0; j < count; j++) { cx += zigzag(geom[i++]); cy += zigzag(geom[i++]); ring.push(tileCoordToLngLat(cx, cy, extent, tx, ty, tz)); }
        } else if (id === 2) { for (let j = 0; j < count; j++) { cx += zigzag(geom[i++]); cy += zigzag(geom[i++]); ring.push(tileCoordToLngLat(cx, cy, extent, tx, ty, tz)); }
        } else if (id === 7) { if (ring.length > 0) { ring.push(ring[0].slice()); rings.push(ring); ring = []; } }
    }
    if (ring.length > 0) rings.push(ring);
    return rings;
}
function decodeMVTBuildings(buffer, tx, ty, tz) {
    const pbf = new Pbf(new Uint8Array(buffer));
    const tile = { layers: [] };
    pbf.readFields(readMVTTile, tile);
    const polygons = [];
    for (const layer of tile.layers) {
        for (const feat of layer.features) {
            if (feat.type === 3 && feat.geom.length > 0) {
                const rings = decodePolygonCoords(feat.geom, layer.extent, tx, ty, tz);
                if (rings.length > 0 && rings[0].length >= 4) polygons.push(rings);
            }
        }
    }
    return polygons;
}

// Shared: add a building polygon to the map and data arrays
function addBuildingToMap(coords, index, lat, lng, radius, sunPos, centerPoint, counters) {
    let polygon;
    try { polygon = turf.polygon([coords]); } catch (e) { return; }
    const centroid = turf.centroid(polygon);
    if (turf.distance(centerPoint, centroid, { units: 'meters' }) > radius) return;

    counters.count++;
    const area = turf.area(polygon);
    counters.totalArea += area;

    let shadedFraction = 0;
    if (sunPos.altitude < Math.PI / 6) { shadedFraction = 0.5; }
    else {
        const bearing = turf.bearing(turf.point([lng, lat]), centroid);
        const sunBearing = sunPos.azimuth * (180 / Math.PI);
        if (Math.abs(bearing - sunBearing) > 90) shadedFraction = 0.3;
    }
    const unshadedArea = area * (1 - shadedFraction);
    counters.totalUnshadedArea += unshadedArea;

    const leafletCoords = coords.map(c => [c[1], c[0]]);
    const polygonLayer = L.polygon(leafletCoords, { color: '#B45309', fillColor: '#B45309', fillOpacity: 0.4, weight: 2 });
    const buildingInfo = { id: index, area, unshadedArea, selected: true, coords: leafletCoords, layer: polygonLayer };
    buildingData.push(buildingInfo);

    polygonLayer.on('click', function (e) {
        L.DomEvent.stopPropagation(e);
        if (manualSelectionMode) {
            buildingInfo.selected = !buildingInfo.selected;
            polygonLayer.setStyle(buildingInfo.selected
                ? { color: '#B45309', fillColor: '#B45309', fillOpacity: 0.4, weight: 2 }
                : { color: '#9CA3AF', fillColor: '#9CA3AF', fillOpacity: 0.2, weight: 1 });
            recalculateEstimates();
        }
    });
    polygonLayer.addTo(buildingsLayer);
}

// Finalize building results on map
function finalizeBuildingResults(counters, radius) {
    const manualSelectionGroup = document.getElementById('manual-selection-group');
    if (manualSelectionGroup) manualSelectionGroup.style.display = counters.count > 0 ? 'block' : 'none';
    const deselectAllBtn = document.getElementById('deselect-all-btn');
    if (deselectAllBtn) deselectAllBtn.style.display = 'none';
    isCalculating = false;
    setTimeout(() => {
        stopLoadingAnimation();
        displayEstimates(counters.totalArea, counters.totalUnshadedArea, radius, 'Roof', counters.count);
    }, 100);
}

// Primary: load buildings from Overture Maps PMTiles
async function loadBuildingsOverture(lat, lng, radius) {
    const source = getOvertureSource();
    if (!source) throw new Error('PMTiles not available');

    const tiles = getTilesForRadius(lat, lng, radius, BUILDING_TILE_ZOOM);
    const centerPoint = turf.point([lng, lat]);
    const sunPos = SunCalc.getPosition(new Date(), lat, lng);
    const counters = { totalArea: 0, totalUnshadedArea: 0, count: 0 };
    let idx = 0;

    for (const tile of tiles) {
        const tileData = await source.getZxy(tile.z, tile.x, tile.y);
        if (!tileData || !tileData.data) continue;
        const polygons = decodeMVTBuildings(tileData.data, tile.x, tile.y, tile.z);
        polygons.forEach(rings => {
            if (rings[0] && rings[0].length >= 4) addBuildingToMap(rings[0], idx++, lat, lng, radius, sunPos, centerPoint, counters);
        });
    }
    finalizeBuildingResults(counters, radius);
}

// Fallback: load buildings from OpenStreetMap Overpass API (improved query)
function loadBuildingsOSM(lat, lng, radius) {
    const centerPoint = turf.point([lng, lat]);
    const query = `[out:json][timeout:30];(way(around:${radius},${lat},${lng})[building];relation(around:${radius},${lat},${lng})[building];);out geom;`;
    const url = `https://overpass-api.de/api/interpreter?data=${encodeURIComponent(query)}`;
    const sunPos = SunCalc.getPosition(new Date(), lat, lng);
    const counters = { totalArea: 0, totalUnshadedArea: 0, count: 0 };

    fetch(url).then(r => r.json()).then(data => {
        data.elements.forEach((element, index) => {
            if (element.geometry && element.geometry.length > 2) {
                const coords = element.geometry.map(p => [p.lon, p.lat]);
                if (coords.length >= 4) addBuildingToMap(coords, index, lat, lng, radius, sunPos, centerPoint, counters);
            }
        });
        finalizeBuildingResults(counters, radius);
    }).catch(e => {
        console.error('Overpass fallback also failed:', e);
        isCalculating = false;
        stopLoadingAnimation();
    });
}

// Main entry: tries Overture Maps first, falls back to OSM Overpass
function loadBuildings(lat, lng, radius) {
    buildingsLayer.clearLayers();
    buildingData = [];
    loadBuildingsOverture(lat, lng, radius).catch(err => {
        console.warn('Overture Maps unavailable, using OpenStreetMap fallback:', err.message);
        loadBuildingsOSM(lat, lng, radius);
    });
}

function loadGrassland(lat, lng, radius) {
    buildingsLayer.clearLayers();
    const centerPoint = turf.point([lng, lat]);

    const query = `[out:json];(
                way(around:${radius},${lat},${lng})[landuse=grass];
                way(around:${radius},${lat},${lng})[landuse=meadow];
                way(around:${radius},${lat},${lng})[leisure=park];
                way(around:${radius},${lat},${lng})[natural=grassland];
            );out geom;`;
    const url = `https://overpass-api.de/api/interpreter?data=${encodeURIComponent(query)}`;

    fetch(url)
        .then(r => r.json())
        .then(data => {
            isCalculating = false; // Reset flag on completion
            let totalArea = 0;
            let totalUnshadedArea = 0;
            const now = new Date();
            const sunPos = SunCalc.getPosition(now, lat, lng);
            const sunAltitude = sunPos.altitude;

            data.elements.forEach(element => {
                if (element.geometry && element.geometry.length > 2) {
                    const coords = element.geometry.map(p => [p.lon, p.lat]);

                    let allPointsInRadius = true;
                    for (const coord of coords) {
                        const point = turf.point(coord);
                        const distance = turf.distance(centerPoint, point, { units: 'meters' });
                        if (distance > radius) {
                            allPointsInRadius = false;
                            break;
                        }
                    }

                    if (allPointsInRadius) {
                        const polygon = turf.polygon([coords]);
                        const area = turf.area(polygon);
                        totalArea += area;

                        let shadedFraction = sunAltitude < Math.PI / 6 ? 0.2 : 0;
                        const unshadedArea = area * (1 - shadedFraction);
                        totalUnshadedArea += unshadedArea;

                        const leafletCoords = coords.map(c => [c[1], c[0]]);
                        L.polygon(leafletCoords, {
                            color: 'green',
                            fillColor: 'green',
                            fillOpacity: 0.2
                        }).addTo(buildingsLayer);
                    }
                }
            });

            stopLoadingAnimation();
            displayEstimates(totalArea, totalUnshadedArea, radius, 'Grassland', 0);
        })
        .catch(e => {
            console.error('Error:', e);
            isCalculating = false; // Reset flag on error
            stopLoadingAnimation();
        });
}

// Function to format numbers with approximations
function formatApproximate(value) {
    if (value === 0) return '0';
    if (value < 1000) {
        return `~${Math.round(value)}`;
    } else if (value < 100000) {
        const thousands = value / 1000;
        return `~${thousands.toFixed(1)}K`;
    } else if (value < 10000000) {
        const lakhs = value / 100000;
        return `~${lakhs.toFixed(1)}L`;
    } else {
        const crores = value / 10000000;
        return `~${crores.toFixed(1)}Cr`;
    }
}

// Short format without the leading tilde for concise display (e.g., 1.2Cr)
function formatApproximateShort(value) {
    if (value === 0) return '0';
    if (value < 1000) {
        return `${Math.round(value)}`;
    } else if (value < 100000) {
        const thousands = value / 1000;
        return `${thousands.toFixed(1)}K`;
    } else if (value < 10000000) {
        const lakhs = value / 100000;
        return `${lakhs.toFixed(1)}L`;
    } else {
        const crores = value / 10000000;
        return `${crores.toFixed(1)}Cr`;
    }
}

function formatApproximateArea(value) {
    if (value === 0) return '0';
    return Math.round(value).toLocaleString('en-IN');
}

function displayEstimates(totalArea, totalUnshadedArea, radius, areaLabel, buildingCount = 0) {
    // Check if no installable area detected
    if (totalUnshadedArea === 0 || totalUnshadedArea < 1) {
        document.getElementById('estimate').innerHTML = `
                    <div class="estimate-header">Analysis Complete</div>
                    <div class="estimate-content">
                        <div style="text-align: center; padding: 40px 20px;">
                            <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin: 0 auto 20px; color: var(--text-secondary);">
                                <circle cx="12" cy="12" r="10"></circle>
                                <line x1="12" y1="8" x2="12" y2="12"></line>
                                <line x1="12" y1="16" x2="12.01" y2="16"></line>
                            </svg>
                            <h3 style="color: var(--text-primary); margin-bottom: 10px;">No Installable Area Detected</h3>
                            <p style="color: var(--text-secondary); font-size: 14px; line-height: 1.6;">
                                No suitable ${areaLabel.toLowerCase()} area was found within the selected radius. 
                                Try adjusting the radius or selecting a different location.
                            </p>
                        </div>
                    </div>
                `;
        return;
    }

    const installationCost = totalUnshadedArea * COST_PER_SQM;
    const totalPowerWatts = totalUnshadedArea * WATTS_PER_SQM;
    const dailyPowerKWh = (totalPowerWatts / 1000) * AVG_SUN_HOURS_PER_DAY;
    const daysLast = dailyPowerKWh / AVG_HOUSEHOLD_CONSUMPTION_KWHR_PER_DAY;

    currentEstimates = {
        totalArea,
        unshadedArea: totalUnshadedArea,
        installationCost,
        dailyPowerKWh,
        daysLast,
        radius,
        areaLabel,
        buildingCount
    };

    const warningHTML = buildingCount > 50 ? `
                <div style="background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.3); border-radius: 8px; padding: 12px; margin-bottom: 15px; display: flex; align-items: start; gap: 10px;">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="rgb(245, 158, 11)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0; margin-top: 2px;">
                        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
                        <line x1="12" y1="9" x2="12" y2="13"></line>
                        <line x1="12" y1="17" x2="12.01" y2="17"></line>
                    </svg>
                    <div style="flex: 1;">
                        <div style="font-weight: 600; color: rgb(245, 158, 11); margin-bottom: 4px;">High Number of Roofs Detected</div>
                        <div style="font-size: 13px; color: var(--text-secondary); line-height: 1.5;">
                            ${buildingCount} roofs were found in the selected area. Estimations may be high due to the large number of roofs selected. Consider reducing the analysis radius for more accurate results.
                        </div>
                    </div>
                </div>
            ` : '';

    document.getElementById('estimate').innerHTML = `
                <div class="estimate-header">Solar Installation Estimates</div>
                <div class="estimate-content">
                    ${warningHTML}
                    <div class="estimate-item">
                        <div class="estimate-label">Total ${areaLabel} Area</div>
                        <div class="estimate-value">${formatApproximateArea(totalArea)} <span class="estimate-unit">mÂ²</span></div>
                    </div>
                    <div class="estimate-item">
                        <div class="estimate-label">Unshaded Area (Usable)</div>
                        <div class="estimate-value">${formatApproximateArea(totalUnshadedArea)} <span class="estimate-unit">mÂ²</span></div>
                    </div>
                    <div class="estimate-item">
                        <div class="estimate-label">Installation Cost</div>
                        <div class="estimate-value">â‚¹${formatApproximate(installationCost)}</div>
                    </div>
                    <div class="estimate-item">
                        <div class="estimate-label">Daily Power Generation</div>
                        <div class="estimate-value">${formatApproximateArea(dailyPowerKWh)} <span class="estimate-unit">kWh</span></div>
                    </div>
                    <div class="estimate-item">
                        <div class="estimate-label">Households Powered</div>
                        <div class="estimate-value">${formatApproximateArea(daysLast)} <span class="estimate-unit">homes/day</span></div>
                    </div>
                    <button class="btn-success" onclick="showFinancialAnalytics()" style="margin-top: 15px; display: flex; align-items: center; justify-content: center; gap: 8px;">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <line x1="18" y1="20" x2="18" y2="10"></line>
                            <line x1="12" y1="20" x2="12" y2="4"></line>
                            <line x1="6" y1="20" x2="6" y2="14"></line>
                        </svg>
                        View Financial Analysis
                    </button>
                </div>
            `;
}

function showFinancialAnalytics() {
    if (!currentEstimates) return;

    const { installationCost, dailyPowerKWh, buildingCount } = currentEstimates;

    // Grid electricity costs (what you would pay WITHOUT solar)
    const annualGridCost = dailyPowerKWh * 365 * GRID_ELECTRICITY_RATE_PER_KWHR;
    const gridCost10Years = annualGridCost * ANALYSIS_PERIOD_YEARS;
    const gridCost25Years = annualGridCost * SOLAR_PANEL_LIFETIME_YEARS;

    // Solar costs (what you pay WITH solar)
    const annualSolarMaintenance = SOLAR_MAINTENANCE_COST_PER_YEAR;
    const solarCost10Years = installationCost + (annualSolarMaintenance * ANALYSIS_PERIOD_YEARS);
    const solarCost25Years = installationCost + (annualSolarMaintenance * SOLAR_PANEL_LIFETIME_YEARS);

    // Savings (Grid cost - Solar cost) - should be POSITIVE if solar saves money
    const totalSavings10Years = gridCost10Years - solarCost10Years;
    const totalSavings25Years = gridCost25Years - solarCost25Years;
    const annualSavings = (gridCost25Years - solarCost25Years) / SOLAR_PANEL_LIFETIME_YEARS;
    const monthlySavings = annualSavings / 12;

    // Payback period - how long until savings = installation cost
    const netAnnualSavings = annualGridCost - annualSolarMaintenance;
    const paybackPeriod = installationCost / netAnnualSavings;

    const roi = ((totalSavings25Years / installationCost) * 100).toFixed(1);

    const savingsClass = totalSavings10Years > 0 ? 'highlight' : '';
    const savingsNote = totalSavings10Years < 0 ?
        `<div style="font-size: 13px; opacity: 0.9; margin-top: 8px;">Note: Positive savings occur after ${paybackPeriod.toFixed(1)} years</div>` : '';

    const analyticsHTML = `
                <div class="key-metrics">
                    <div class="metric-card ${savingsClass}">
                        <div class="metric-label">${ANALYSIS_PERIOD_YEARS}-Year Net Savings</div>
                        <div class="metric-value">${totalSavings10Years >= 0 ? '+' : ''}â‚¹${formatApproximate(Math.abs(totalSavings10Years))}</div>
                        <div class="metric-subtitle">After ${ANALYSIS_PERIOD_YEARS}-year period${savingsNote}</div>
                    </div>
                    
                    <div class="metric-card">
                        <div class="metric-label">Payback Period</div>
                        <div class="metric-value">~${paybackPeriod.toFixed(1)} <span style="font-size: 16px;">years</span></div>
                        <div class="metric-subtitle">Break-even point</div>
                    </div>
                    
                    <div class="metric-card ${totalSavings25Years > 0 ? 'highlight' : ''}">
                        <div class="metric-label">25-Year ROI</div>
                        <div class="metric-value">~${roi}%</div>
                        <div class="metric-subtitle">Lifetime return</div>
                    </div>
                    
                  
                    ${buildingCount > 0 ? `
                    <div class="metric-card">
                        <div class="metric-label">Annual Savings Per Home</div>
                        <div class="metric-value">â‚¹${formatApproximate(netAnnualSavings / buildingCount)}</div>
                        <div class="metric-subtitle">Average per ${buildingCount} ${buildingCount === 1 ? 'home' : 'homes'}</div>
                    </div>
                    ` : ''}
                </div>
                
                <div class="analytics-section">
                    <h3>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display: inline-block; vertical-align: middle; margin-right: 8px;">
                            <line x1="12" y1="1" x2="12" y2="23"></line>
                            <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path>
                        </svg>
                        ${ANALYSIS_PERIOD_YEARS}-Year Cost Analysis
                    </h3>
                    <div class="comparison-grid">
                        <div class="comparison-card grid">
                            <h4>
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display: inline-block; vertical-align: middle; margin-right: 8px;">
                                    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>
                                </svg>
                                Grid Electricity
                            </h4>
                            <div class="comparison-item">
                                <span>Annual Cost</span>
                                <span>â‚¹${formatApproximate(annualGridCost)}</span>
                            </div>
                            <div class="comparison-item">
                                <span>${ANALYSIS_PERIOD_YEARS}-Year Total</span>
                                <span>â‚¹${formatApproximate(gridCost10Years)}</span>
                            </div>
                            <div class="comparison-item">
                                <span>Rate per kWh</span>
                                <span>â‚¹${GRID_ELECTRICITY_RATE_PER_KWHR}</span>
                            </div>
                            <div class="comparison-item">
                                <span>Upfront Cost</span>
                                <span>â‚¹0</span>
                            </div>
                        </div>
                        
                        <div class="comparison-card solar">
                            <h4>
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display: inline-block; vertical-align: middle; margin-right: 8px;">
                                    <circle cx="12" cy="12" r="5"></circle>
                                    <line x1="12" y1="1" x2="12" y2="3"></line>
                                    <line x1="12" y1="21" x2="12" y2="23"></line>
                                    <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>
                                    <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
                                    <line x1="1" y1="12" x2="3" y2="12"></line>
                                    <line x1="21" y1="12" x2="23" y2="12"></line>
                                    <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>
                                    <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
                                </svg>
                                Solar Energy
                            </h4>
                            <div class="comparison-item">
                                <span>Installation Cost</span>
                                <span>â‚¹${formatApproximate(installationCost)}</span>
                            </div>
                            <div class="comparison-item">
                                <span>Maintenance (${ANALYSIS_PERIOD_YEARS} yrs)</span>
                                <span>â‚¹${formatApproximate(annualSolarMaintenance * ANALYSIS_PERIOD_YEARS)}</span>
                            </div>
                            <div class="comparison-item">
                                <span>${ANALYSIS_PERIOD_YEARS}-Year Total Cost</span>
                                <span>â‚¹${formatApproximate(solarCost10Years)}</span>
                            </div>
                            <div class="comparison-item" style="background: ${totalSavings10Years >= 0 ? 'rgba(16, 185, 129, 0.1)' : 'rgba(239, 68, 68, 0.1)'}; margin: -14px; margin-top: 14px; padding: 14px; border-radius: 8px;">
                                <span><strong>Net Difference</strong></span>
                                <span style="color: ${totalSavings10Years >= 0 ? '#10b981' : '#ef4444'}; font-size: 18px;"><strong>${totalSavings10Years >= 0 ? 'Save' : 'Invest'} â‚¹${formatApproximate(Math.abs(totalSavings10Years))}</strong></span>
                            </div>
                        </div>
                    </div>
                </div>
                
                <div class="savings-highlight" style="background: linear-gradient(135deg, ${totalSavings25Years > 0 ? '#10b981 0%, #059669' : '#3b82f6 0%, #1e40af'} 100%);">
                    <h3>25-Year Lifetime Analysis</h3>
                    <div class="amount">${totalSavings25Years >= 0 ? '+' : ''}â‚¹${formatApproximate(Math.abs(totalSavings25Years))}</div>
                    <div class="period">Total ${totalSavings25Years >= 0 ? 'savings' : 'net investment'} over panel lifetime â€¢ ROI: ~${roi}%</div>
                </div>
                
                <div class="analytics-section">
                    <h3>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display: inline-block; vertical-align: middle; margin-right: 8px;">
                            <line x1="18" y1="20" x2="18" y2="10"></line>
                            <line x1="12" y1="20" x2="12" y2="4"></line>
                            <line x1="6" y1="20" x2="6" y2="14"></line>
                        </svg>
                        Long-Term Comparison (25 Years)
                    </h3>
                    <div class="comparison-grid">
                        <div class="comparison-card grid">
                            <h4>
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display: inline-block; vertical-align: middle; margin-right: 8px;">
                                    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>
                                </svg>
                                Grid Electricity (25 yrs)
                            </h4>
                            <div class="comparison-item">
                                <span>Total Cost</span>
                                <span>â‚¹${formatApproximate(gridCost25Years)}</span>
                            </div>
                            <div class="comparison-item">
                                <span>Monthly Average</span>
                                <span>â‚¹${formatApproximate(annualGridCost / 12)}</span>
                            </div>
                            <div class="comparison-item">
                                <span>Price Volatility</span>
                                <span>Subject to increases</span>
                            </div>
                        </div>
                        
                        <div class="comparison-card solar">
                            <h4>
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display: inline-block; vertical-align: middle; margin-right: 8px;">
                                    <circle cx="12" cy="12" r="5"></circle>
                                    <line x1="12" y1="1" x2="12" y2="3"></line>
                                    <line x1="12" y1="21" x2="12" y2="23"></line>
                                    <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>
                                    <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
                                    <line x1="1" y1="12" x2="3" y2="12"></line>
                                    <line x1="21" y1="12" x2="23" y2="12"></line>
                                    <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>
                                    <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
                                </svg>
                                Solar Energy (25 yrs)
                            </h4>
                            <div class="comparison-item">
                                <span>Total Cost</span>
                                <span>â‚¹${formatApproximate(solarCost25Years)}</span>
                            </div>
                            <div class="comparison-item">
                                <span>After Payback (${(25 - paybackPeriod).toFixed(1)} yrs)</span>
                                <span>Free electricity + maintenance</span>
                            </div>
                            <div class="comparison-item">
                                <span>Price Stability</span>
                                <span>Fixed & predictable</span>
                            </div>
                        </div>
                    </div>
                </div>
                
                <div class="analytics-section">
                    <h3>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display: inline-block; vertical-align: middle; margin-right: 8px;">
                            <circle cx="12" cy="12" r="10"></circle>
                            <line x1="2" y1="12" x2="22" y2="12"></line>
                            <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
                        </svg>
                        Environmental Impact
                    </h3>
                    <div class="key-metrics">
                        <div class="metric-card">
                            <div class="metric-label">Energy Generated (25 yrs)</div>
                            <div class="metric-value">${((dailyPowerKWh * 365 * 25) / 1000).toFixed(1)} <span style="font-size: 18px;">MWh</span></div>
                            <div class="metric-subtitle">Megawatt-hours</div>
                        </div>
                        
                        <div class="metric-card">
                            <div class="metric-label">COâ‚‚ Emissions Prevented</div>
                            <div class="metric-value">${((dailyPowerKWh * 365 * 25 * 0.82) / 1000).toFixed(1)} <span style="font-size: 18px;">tons</span></div>
                            <div class="metric-subtitle">Carbon dioxide saved</div>
                        </div>
                        
                        <div class="metric-card">
                            <div class="metric-label">Trees Equivalent</div>
                            <div class="metric-value">${(((dailyPowerKWh * 365 * 25 * 0.82) / 1000) * 50).toFixed(0)}</div>
                            <div class="metric-subtitle">Trees planted equivalent</div>
                        </div>
                    </div>
                </div>
                
                <div class="analytics-section">
                    <h3>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display: inline-block; vertical-align: middle; margin-right: 8px;">
                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                            <polyline points="14 2 14 8 20 8"></polyline>
                            <line x1="16" y1="13" x2="8" y2="13"></line>
                            <line x1="16" y1="17" x2="8" y2="17"></line>
                            <polyline points="10 9 9 9 8 9"></polyline>
                        </svg>
                        Data Sources & Methodology
                    </h3>
                    <div style="background: var(--bg-secondary); padding: 24px; border-radius: 12px; border: 1px solid var(--border);">
                        <p style="color: var(--text-secondary); font-size: 14px; line-height: 1.8; margin-bottom: 16px;">
                            This analysis is based on official data from Government of India sources and industry standards:
                        </p>
                        <ul style="color: var(--text-primary); font-size: 13px; line-height: 2; padding-left: 20px; margin: 0;">
                            <li><strong><a href="https://mnre.gov.in" target="_blank" style="color: var(--accent); text-decoration: none; transition: all 0.3s ease;">Ministry of New and Renewable Energy (MNRE)</a></strong> - Solar policies, costs, and incentives</li>
                            <li><strong><a href="https://cea.nic.in" target="_blank" style="color: var(--accent); text-decoration: none; transition: all 0.3s ease;">Central Electricity Authority (CEA)</a></strong> - National electricity tariffs (2024 data)</li>
                            <li><strong><a href="https://mausam.imd.gov.in" target="_blank" style="color: var(--accent); text-decoration: none; transition: all 0.3s ease;">India Meteorological Department (IMD)</a></strong> - Solar irradiance and average sun hours</li>
                            <li><strong><a href="https://nise.res.in" target="_blank" style="color: var(--accent); text-decoration: none; transition: all 0.3s ease;">National Institute of Solar Energy (NISE)</a></strong> - Technical specifications and efficiency standards</li>
                            <li><strong><a href="https://beeindia.gov.in" target="_blank" style="color: var(--accent); text-decoration: none; transition: all 0.3s ease;">Bureau of Energy Efficiency (BEE)</a></strong> - Energy consumption patterns and benchmarks</li>
                            <li><strong>Indian Solar Market Reports 2024-2025</strong> - Current market pricing and installation costs</li>
                            <li><strong><a href="https://www.openstreetmap.org" target="_blank" style="color: var(--accent); text-decoration: none; transition: all 0.3s ease;">OpenStreetMap (OSM)</a></strong> - Geographic and building footprint data</li>
                        </ul>
                        <style>
                            .analytics-section ul li a:hover {
                                color: var(--accent-light) !important;
                                text-decoration: underline !important;
                            }
                        </style>
                        <p style="color: var(--text-secondary); font-size: 12px; margin-top: 16px; font-style: italic;">
                            Note: Calculations use industry averages. Actual costs may vary based on location, system quality, and local conditions.
                        </p>
                    </div>
                </div>
                
                <div class="analytics-section">
                    <h3>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display: inline-block; vertical-align: middle; margin-right: 8px;">
                            <circle cx="12" cy="12" r="10"></circle>
                            <polyline points="12 6 12 12 16 14"></polyline>
                        </svg>
                        Investment Timeline
                    </h3>
                    <div class="key-metrics">
                        <div class="metric-card">
                            <div class="metric-label">Year 0</div>
                            <div class="metric-value">-â‚¹${formatApproximateShort(Math.abs(installationCost))}</div>
                            <div class="metric-subtitle">Initial investment</div>
                        </div>
                        
                        <div class="metric-card">
                            <div class="metric-label">Year ${paybackPeriod.toFixed(1)}</div>
                            <div class="metric-value">â‚¹0</div>
                            <div class="metric-subtitle">Break-even point</div>
                        </div>
                        
                        <div class="metric-card ${totalSavings25Years > 0 ? 'highlight' : ''}">
                            <div class="metric-label">Year 25</div>
                            <div class="metric-value">${totalSavings25Years >= 0 ? '+' : ''}â‚¹${formatApproximateShort(Math.abs(totalSavings25Years))}</div>
                            <div class="metric-subtitle">Net ${totalSavings25Years >= 0 ? 'savings' : 'position'}</div>
                        </div>
                    </div>
                </div>
            `;

    document.getElementById('analytics-data').innerHTML = analyticsHTML;
    document.getElementById('analytics-modal').classList.add('show');

    createSavingsChart(installationCost, annualGridCost, annualSolarMaintenance);
}

function createSavingsChart(installationCost, annualGridCost, annualMaintenance) {
    const ctx = document.getElementById('savings-chart');
    if (window.savingsChart) window.savingsChart.destroy();

    const years = Array.from({ length: 26 }, (_, i) => i);
    const gridCosts = years.map(y => annualGridCost * y);
    const solarCosts = years.map(y => installationCost + (annualMaintenance * y));

    window.savingsChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels: years,
            datasets: [{
                label: 'Grid Electricity Cost',
                data: gridCosts,
                borderColor: '#ef4444',
                backgroundColor: 'rgba(239, 68, 68, 0.15)',
                borderWidth: 3,
                tension: 0.4,
                pointRadius: 0,
                pointHoverRadius: 8,
                fill: true,
                pointHoverBackgroundColor: '#ef4444',
                pointHoverBorderColor: '#ffffff',
                pointHoverBorderWidth: 2
            }, {
                label: 'Solar Energy Cost',
                data: solarCosts,
                borderColor: '#10b981',
                backgroundColor: 'rgba(16, 185, 129, 0.15)',
                borderWidth: 3,
                tension: 0.4,
                pointRadius: 0,
                pointHoverRadius: 8,
                fill: true,
                pointHoverBackgroundColor: '#10b981',
                pointHoverBorderColor: '#ffffff',
                pointHoverBorderWidth: 2
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: true,
            interaction: {
                intersect: false,
                mode: 'index'
            },
            plugins: {
                title: {
                    display: true,
                    text: 'Cumulative Cost Comparison Over 25 Years',
                    font: {
                        size: 18,
                        weight: 'bold'
                    },
                    color: document.body.classList.contains('light-mode') ? '#0f172a' : '#ffffff',
                    padding: {
                        top: 10,
                        bottom: 20
                    }
                },
                legend: {
                    display: true,
                    position: 'top',
                    align: 'center',
                    labels: {
                        font: {
                            size: 14,
                            weight: '600'
                        },
                        padding: 20,
                        usePointStyle: true,
                        pointStyle: 'circle',
                        color: document.body.classList.contains('light-mode') ? '#0f172a' : '#ffffff'
                    }
                },
                tooltip: {
                    backgroundColor: 'rgba(0, 0, 0, 0.85)',
                    padding: 14,
                    titleFont: {
                        size: 14,
                        weight: 'bold'
                    },
                    bodyFont: {
                        size: 13
                    },
                    borderColor: 'rgba(255, 255, 255, 0.1)',
                    borderWidth: 1,
                    cornerRadius: 8,
                    displayColors: true,
                    callbacks: {
                        label: function (context) {
                            const value = context.parsed.y;
                            if (value >= 10000000) {
                                return context.dataset.label + ': â‚¹' + (value / 10000000).toFixed(2) + ' Cr';
                            } else if (value >= 100000) {
                                return context.dataset.label + ': â‚¹' + (value / 100000).toFixed(2) + ' L';
                            } else {
                                return context.dataset.label + ': â‚¹' + (value / 1000).toFixed(1) + 'K';
                            }
                        }
                    }
                }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    grid: {
                        color: document.body.classList.contains('light-mode') ? 'rgba(0, 0, 0, 0.1)' : 'rgba(255, 255, 255, 0.1)',
                        lineWidth: 1,
                        drawBorder: false
                    },
                    ticks: {
                        callback: (value) => {
                            if (value >= 10000000) {
                                return 'â‚¹' + (value / 10000000).toFixed(1) + 'Cr';
                            } else if (value >= 100000) {
                                return 'â‚¹' + (value / 100000).toFixed(1) + 'L';
                            } else {
                                return 'â‚¹' + (value / 1000).toFixed(0) + 'K';
                            }
                        },
                        font: {
                            size: 12,
                            weight: '500'
                        },
                        color: document.body.classList.contains('light-mode') ? '#0f172a' : '#ffffff',
                        padding: 10
                    },
                    title: {
                        display: true,
                        text: 'Cumulative Cost',
                        font: {
                            size: 14,
                            weight: '600'
                        },
                        color: document.body.classList.contains('light-mode') ? '#0f172a' : '#ffffff',
                        padding: {
                            top: 10,
                            bottom: 10
                        }
                    }
                },
                x: {
                    grid: {
                        color: document.body.classList.contains('light-mode') ? 'rgba(0, 0, 0, 0.1)' : 'rgba(255, 255, 255, 0.1)',
                        lineWidth: 1,
                        drawBorder: false
                    },
                    ticks: {
                        font: {
                            size: 12,
                            weight: '500'
                        },
                        color: document.body.classList.contains('light-mode') ? '#0f172a' : '#ffffff',
                        padding: 10
                    },
                    title: {
                        display: true,
                        text: 'Years',
                        font: {
                            size: 14,
                            weight: '600'
                        },
                        color: document.body.classList.contains('light-mode') ? '#0f172a' : '#ffffff',
                        padding: {
                            top: 10,
                            bottom: 10
                        }
                    }
                }
            }
        }
    });
}

function closeAnalytics() {
    document.getElementById('analytics-modal').classList.remove('show');
}


function downloadPDF() {
    if (!currentEstimates) return;

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();

    const pageWidth = doc.internal.pageSize.getWidth();
    let yPos = 20;

    // Professional Header with gradient effect
    doc.setFillColor(245, 158, 11);
    doc.rect(0, 0, pageWidth, 40, 'F');
    doc.setFillColor(251, 191, 36);
    doc.rect(0, 30, pageWidth, 10, 'F');

    doc.setFontSize(28);
    doc.setTextColor(255, 255, 255);
    doc.setFont(undefined, 'bold');
    doc.text('Solynx', pageWidth / 2, 18, { align: 'center' });

    doc.setFontSize(14);
    doc.setFont(undefined, 'normal');
    doc.text('Financial Analysis & ROI Report', pageWidth / 2, 26, { align: 'center' });

    doc.setFontSize(9);
    doc.text(`Generated: ${new Date().toLocaleDateString('en-IN', {
        year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit'
    })}`, pageWidth / 2, 34, { align: 'center' });

    yPos = 45;

    // Installation Details
    doc.setFillColor(248, 250, 252);
    doc.rect(15, yPos, pageWidth - 30, 50, 'F');

    doc.setTextColor(30, 58, 138);
    doc.setFontSize(14);
    doc.setFont(undefined, 'bold');
    doc.text('Installation Details', 20, yPos + 8);

    doc.setTextColor(0, 0, 0);
    doc.setFontSize(10);
    doc.setFont(undefined, 'normal');

    yPos += 16;
    doc.text(`Location: ${document.getElementById('location-search').value}`, 20, yPos);
    yPos += 7;
    doc.text(`Analysis Type: ${currentEstimates.areaLabel} Area`, 20, yPos);
    yPos += 7;
    doc.text(`Analysis Radius: ${currentEstimates.radius} meters`, 20, yPos);
    yPos += 7;
    doc.text(`Total ${currentEstimates.areaLabel} Area: ${formatApproximateArea(currentEstimates.totalArea)} mÂ²`, 20, yPos);
    yPos += 7;
    doc.text(`Usable Area (Unshaded): ${formatApproximateArea(currentEstimates.unshadedArea)} mÂ²`, 20, yPos);
    yPos += 7;
    doc.text(`Daily Power Generation: ${formatApproximateArea(currentEstimates.dailyPowerKWh)} kWh`, 20, yPos);

    yPos += 15;

    // Financial Summary - Professional styling
    const annualGridCost = currentEstimates.dailyPowerKWh * 365 * GRID_ELECTRICITY_RATE_PER_KWHR;
    const gridCost10Years = annualGridCost * ANALYSIS_PERIOD_YEARS;
    const gridCost25Years = annualGridCost * SOLAR_PANEL_LIFETIME_YEARS;
    const solarCost10Years = currentEstimates.installationCost + (SOLAR_MAINTENANCE_COST_PER_YEAR * ANALYSIS_PERIOD_YEARS);
    const solarCost25Years = currentEstimates.installationCost + (SOLAR_MAINTENANCE_COST_PER_YEAR * SOLAR_PANEL_LIFETIME_YEARS);
    const totalSavings10Years = gridCost10Years - solarCost10Years;
    const totalSavings25Years = gridCost25Years - solarCost25Years;
    const annualSavings = (gridCost25Years - solarCost25Years) / SOLAR_PANEL_LIFETIME_YEARS;
    const netAnnualSavings = annualGridCost - SOLAR_MAINTENANCE_COST_PER_YEAR;
    const paybackPeriod = currentEstimates.installationCost / netAnnualSavings;
    const roi = ((totalSavings25Years / currentEstimates.installationCost) * 100).toFixed(1);

    doc.setFillColor(236, 253, 245);
    doc.roundedRect(15, yPos, pageWidth - 30, 70, 3, 3, 'F');
    doc.setDrawColor(16, 185, 129);
    doc.setLineWidth(0.5);
    doc.roundedRect(15, yPos, pageWidth - 30, 70, 3, 3, 'S');

    doc.setTextColor(16, 185, 129);
    doc.setFontSize(16);
    doc.setFont(undefined, 'bold');
    doc.text('Financial Summary', 20, yPos + 10);

    doc.setTextColor(30, 41, 59);
    doc.setFontSize(10);
    doc.setFont(undefined, 'normal');

    yPos += 18;
    doc.setFont(undefined, 'bold');
    doc.text('Installation Cost:', 20, yPos);
    doc.setFont(undefined, 'normal');
    doc.text(`Rs.${formatApproximate(currentEstimates.installationCost)}`, 60, yPos);
    yPos += 8;

    doc.setFont(undefined, 'bold');
    doc.text('Cost per sq.m:', 20, yPos);
    doc.setFont(undefined, 'normal');
    doc.text(`Rs.${COST_PER_SQM.toLocaleString('en-IN')}`, 60, yPos);
    yPos += 8;

    doc.setFont(undefined, 'bold');
    doc.text('Annual Grid Cost:', 20, yPos);
    doc.setFont(undefined, 'normal');
    doc.text(`Rs.${formatApproximate(annualGridCost)}`, 60, yPos);
    yPos += 8;

    doc.setFont(undefined, 'bold');
    doc.text('Annual Maintenance:', 20, yPos);
    doc.setFont(undefined, 'normal');
    doc.text(`Rs.${formatApproximate(SOLAR_MAINTENANCE_COST_PER_YEAR)}`, 60, yPos);
    yPos += 8;

    doc.setFont(undefined, 'bold');
    doc.text('Annual Savings:', 20, yPos);
    doc.setFont(undefined, 'normal');
    doc.setTextColor(16, 185, 129);
    doc.text(`Rs.${formatApproximate(netAnnualSavings)}`, 60, yPos);
    doc.setTextColor(30, 41, 59);
    yPos += 8;

    doc.setFont(undefined, 'bold');
    doc.text('Payback Period:', 20, yPos);
    doc.setFont(undefined, 'normal');
    doc.text(`~${paybackPeriod.toFixed(1)} years`, 60, yPos);
    yPos += 8;

    doc.setFont(undefined, 'bold');
    doc.text('ROI (25 years):', 20, yPos);
    doc.setFont(undefined, 'normal');
    doc.setTextColor(16, 185, 129);
    doc.text(`~${roi}%`, 60, yPos);
    doc.setTextColor(30, 41, 59);
    yPos += 8;

    doc.setFont(undefined, 'bold');
    doc.setTextColor(16, 185, 129);
    doc.text(`${ANALYSIS_PERIOD_YEARS}-Year Savings:`, 20, yPos);
    doc.setFont(undefined, 'bold');
    doc.text(`Rs.${formatApproximate(Math.abs(totalSavings10Years))}`, 60, yPos);

    yPos += 15;

    // Highlight Box - Professional styling
    doc.setFillColor(245, 158, 11);
    doc.roundedRect(15, yPos, pageWidth - 30, 25, 3, 3, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(16);
    doc.setFont(undefined, 'bold');
    doc.text(`25-Year Total Savings: Rs.${totalSavings25Years.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`, pageWidth / 2, yPos + 10, { align: 'center' });
    doc.setFontSize(11);
    doc.text(`Lifetime Return on Investment: ${roi}%`, pageWidth / 2, yPos + 18, { align: 'center' });

    yPos += 30;

    // Comparison
    doc.setFillColor(248, 249, 250);
    doc.rect(15, yPos, pageWidth - 30, 40, 'F');

    doc.setTextColor(30, 58, 138);
    doc.setFontSize(14);
    doc.setFont(undefined, 'bold');
    doc.text(`${ANALYSIS_PERIOD_YEARS}-Year Cost Comparison`, 20, yPos + 8);

    doc.setTextColor(0, 0, 0);
    doc.setFontSize(10);
    doc.setFont(undefined, 'normal');

    yPos += 16;
    doc.text(`Grid Electricity (${ANALYSIS_PERIOD_YEARS} years): Rs.${gridCost10Years.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`, 20, yPos);
    yPos += 7;
    doc.text(`Solar Energy (${ANALYSIS_PERIOD_YEARS} years): Rs.${solarCost10Years.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`, 20, yPos);
    yPos += 7;
    doc.setFont(undefined, 'bold');
    doc.setTextColor(16, 185, 129);
    doc.text(`Your ${ANALYSIS_PERIOD_YEARS}-Year Savings: Rs.${totalSavings10Years.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`, 20, yPos);
    doc.setTextColor(0, 0, 0);
    doc.setFont(undefined, 'normal');
    yPos += 7;
    doc.text(`Monthly Average Savings: Rs.${(totalSavings10Years / (ANALYSIS_PERIOD_YEARS * 12)).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`, 20, yPos);

    // Add second page for details
    doc.addPage();
    yPos = 20;

    doc.setFillColor(30, 58, 138);
    doc.rect(0, 0, pageWidth, 25, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(16);
    doc.setFont(undefined, 'bold');
    doc.text('Environmental Impact & Data Sources', pageWidth / 2, 15, { align: 'center' });

    yPos = 35;

    // Environmental Impact
    doc.setFillColor(220, 252, 231);
    doc.rect(15, yPos, pageWidth - 30, 28, 'F');

    doc.setTextColor(34, 139, 34);
    doc.setFontSize(12);
    doc.setFont(undefined, 'bold');
    doc.text('Environmental Impact (25 Years)', 20, yPos + 8);

    doc.setTextColor(0, 0, 0);
    doc.setFontSize(9);
    doc.setFont(undefined, 'normal');

    const annualKWh = currentEstimates.dailyPowerKWh * 365;
    const co2Saved = (annualKWh * 25 * 0.82) / 1000;

    yPos += 16;
    doc.text(`Total Energy Generated: ${(annualKWh * 25).toLocaleString('en-IN', { maximumFractionDigits: 0 })} kWh`, 20, yPos);
    yPos += 6;
    doc.text(`CO2 Emissions Prevented: ${co2Saved.toFixed(1)} tons`, 20, yPos);
    yPos += 6;
    doc.text(`Equivalent to planting ${(co2Saved * 50).toFixed(0)} trees`, 20, yPos);

    yPos += 15;

    // Data Sources - Professional styling
    doc.setFillColor(240, 248, 255);
    doc.roundedRect(15, yPos, pageWidth - 30, 110, 3, 3, 'F');
    doc.setDrawColor(59, 130, 246);
    doc.setLineWidth(0.5);
    doc.roundedRect(15, yPos, pageWidth - 30, 110, 3, 3, 'S');

    doc.setTextColor(30, 58, 138);
    doc.setFontSize(14);
    doc.setFont(undefined, 'bold');
    doc.text('Data Sources & Methodology', 20, yPos + 10);

    doc.setTextColor(30, 41, 59);
    doc.setFontSize(9);
    doc.setFont(undefined, 'normal');

    yPos += 18;
    doc.setFont(undefined, 'bold');
    doc.text('Key Parameters:', 20, yPos);
    doc.setFont(undefined, 'normal');
    yPos += 6;
    doc.text(`â€¢ Analysis Period: ${ANALYSIS_PERIOD_YEARS} years | 25 years (Lifetime)`, 22, yPos);
    yPos += 6;
    doc.text(`â€¢ Solar Panel Efficiency: ${WATTS_PER_SQM}W/mÂ² | Peak Sun Hours: ${AVG_SUN_HOURS_PER_DAY}h/day`, 22, yPos);
    yPos += 6;
    doc.text(`â€¢ Installation Cost: Rs.${COST_PER_SQM.toLocaleString('en-IN')}/mÂ²`, 22, yPos);
    yPos += 6;
    doc.text(`â€¢ Grid Rate: Rs.${GRID_ELECTRICITY_RATE_PER_KWHR}/kWh | Maintenance: Rs.${SOLAR_MAINTENANCE_COST_PER_YEAR.toLocaleString('en-IN')}/year`, 22, yPos);
    yPos += 10;

    doc.setFont(undefined, 'bold');
    doc.setTextColor(30, 58, 138);
    doc.text('Official Government Sources:', 20, yPos);
    doc.setFont(undefined, 'normal');
    doc.setTextColor(30, 41, 59);
    yPos += 7;
    doc.setTextColor(59, 130, 246);
    doc.text('â€¢ Ministry of New and Renewable Energy (MNRE), GoI - https://mnre.gov.in', 22, yPos);
    doc.setTextColor(30, 41, 59);
    yPos += 6;
    doc.setTextColor(59, 130, 246);
    doc.text('â€¢ Central Electricity Authority (CEA) - https://cea.nic.in', 22, yPos);
    doc.setTextColor(30, 41, 59);
    yPos += 6;
    doc.setTextColor(59, 130, 246);
    doc.text('â€¢ India Meteorological Department (IMD) - https://mausam.imd.gov.in', 22, yPos);
    doc.setTextColor(30, 41, 59);
    yPos += 6;
    doc.setTextColor(59, 130, 246);
    doc.text('â€¢ National Institute of Solar Energy (NISE) - https://nise.res.in', 22, yPos);
    doc.setTextColor(30, 41, 59);
    yPos += 6;
    doc.setTextColor(59, 130, 246);
    doc.text('â€¢ Bureau of Energy Efficiency (BEE) - https://beeindia.gov.in', 22, yPos);
    doc.setTextColor(30, 41, 59);
    yPos += 6;
    doc.text('â€¢ Indian Solar Market Reports 2024-2025 - Current market pricing', 22, yPos);
    yPos += 6;
    doc.setTextColor(59, 130, 246);
    doc.text('â€¢ OpenStreetMap (OSM) - https://www.openstreetmap.org', 22, yPos);
    doc.setTextColor(30, 41, 59);

    yPos += 15;

    // Disclaimer
    doc.setFillColor(255, 243, 205);
    doc.rect(15, yPos, pageWidth - 30, 25, 'F');

    doc.setTextColor(133, 100, 4);
    doc.setFontSize(10);
    doc.setFont(undefined, 'bold');
    doc.text('âš  Important Disclaimer', 20, yPos + 8);

    doc.setTextColor(0, 0, 0);
    doc.setFontSize(8);
    doc.setFont(undefined, 'normal');

    yPos += 15;
    doc.text('This report provides estimates based on ' + ANALYSIS_PERIOD_YEARS + '-year and 25-year analysis periods using industry', 20, yPos);
    yPos += 5;
    doc.text('averages. Actual costs and savings may vary based on location, system quality, installation', 20, yPos);
    yPos += 5;
    doc.text('specifics, and local electricity rates. Consult certified solar installers for detailed assessments.', 20, yPos);

    // Footer
    for (let i = 1; i <= doc.internal.pages.length - 1; i++) {
        doc.setPage(i);
        doc.setFontSize(7);
        doc.setTextColor(150, 150, 150);
        doc.text('Generated by Solynx - Solar Panel Installation Estimator', pageWidth / 2, 285, { align: 'center' });
        doc.text(`Page ${i} of ${doc.internal.pages.length - 1}`, pageWidth / 2, 290, { align: 'center' });
    }

    doc.save(`Solynx-${ANALYSIS_PERIOD_YEARS}Year-Report-${new Date().toISOString().split('T')[0]}.pdf`);
}
// Navbar scroll effect
const navbar = document.getElementById('navbar');
if (navbar) {
    window.addEventListener('scroll', () => {
        if (window.scrollY > 50) {
            navbar.classList.add('scrolled');
        } else {
            navbar.classList.remove('scrolled');
        }
    });
}

// Set theme based on time of day
function setThemeByTime() {
    const now = new Date();
    const hour = now.getHours();
    // 6 AM to 7 PM = day (light mode), 7 PM to 6 AM = night (dark mode)
    const isDay = hour >= 6 && hour < 19;
    if (isDay) {
        document.body.classList.add('light-mode');
    } else {
        document.body.classList.remove('light-mode');
    }
    updateThemeIcon();
}

function updateThemeIcon() {
    const isLightMode = document.body.classList.contains('light-mode');
    const sunIcon = '<svg id="navbar-theme-toggle-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>';
    const moonIcon = '<svg id="navbar-theme-toggle-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>';
    const themeIcon = isLightMode ? sunIcon : moonIcon;
    const navbarToggle = document.getElementById('navbar-theme-toggle');
    if (navbarToggle) {
        navbarToggle.innerHTML = themeIcon;
    }
}

// Theme Toggle - navbar only
function toggleTheme() {
    document.body.classList.toggle('light-mode');
    updateThemeIcon();
}

// Set initial theme based on time
setThemeByTime();

// Navbar theme toggle
const navbarThemeToggle = document.getElementById('navbar-theme-toggle');
if (navbarThemeToggle) {
    navbarThemeToggle.addEventListener('click', toggleTheme);
}

// Hamburger Menu
const hamburger = document.getElementById('hamburger');
const navLinks = document.getElementById('navLinks');

if (hamburger && navLinks) {
    hamburger.addEventListener('click', () => {
        hamburger.classList.toggle('active');
        navLinks.classList.toggle('active');
    });

    document.querySelectorAll('.nav-links a').forEach(link => {
        link.addEventListener('click', () => {
            hamburger.classList.remove('active');
            navLinks.classList.remove('active');
        });
    });
}

// Handle email verification callback from Supabase
window.addEventListener('load', async () => {
    initMap();

    // Check for email verification callback (Supabase adds hash fragments)
    const hashParams = new URLSearchParams(window.location.hash.substring(1));
    const accessToken = hashParams.get('access_token');
    const type = hashParams.get('type');

    if (accessToken && type === 'email') {
        // User is returning from email verification
        // Supabase should have already set the session, but we'll verify
        try {
            const { data: { session }, error } = await sb.auth.getSession();
            if (session && !error) {
                // Session is set, user is verified
                console.log('Email verification successful');
                // Clear the hash from URL
                window.history.replaceState(null, '', window.location.pathname);
            }
        } catch (e) {
            console.error('Error checking verification session:', e);
        }
    }

    await checkSession();
});

document.addEventListener('click', (e) => {
    if (!e.target.closest('.input-group')) {
        document.getElementById('suggestions').style.display = 'none';
    }
});

document.getElementById('analytics-modal').addEventListener('click', (e) => {
    if (e.target.id === 'analytics-modal') {
        closeAnalytics();
    }
});

// Chatbot functionality - matches index.js exactly
const chatButton = document.getElementById('chatbot-button');
const chatWindow = document.getElementById('chat-window');
const closeChat = document.getElementById('close-chat');
const chatMessages = document.getElementById('chat-messages');
const chatInput = document.getElementById('chat-input');
const sendButton = document.getElementById('send-button');
const CHAT_STORAGE_KEY = 'solynx_chat_history';

function loadChatHistory() {
    if (!chatMessages) return;

    try {
        const history = localStorage.getItem(CHAT_STORAGE_KEY);
        if (history) {
            const messages = JSON.parse(history);
            chatMessages.innerHTML = '';
            messages.forEach(msg => {
                addMessageToDOM(msg.text, msg.sender, false);
            });
        } else {
            const welcomeMsg = "Hello! I'm your Solynx assistant. How can I help you explore solar energy solutions today?";
            addMessageToDOM(welcomeMsg, 'bot', false);
        }
    } catch (e) {
        console.error('Error loading chat history:', e);
        const welcomeMsg = "Hello! I'm your Solynx assistant. How can I help you explore solar energy solutions today?";
        addMessageToDOM(welcomeMsg, 'bot', false);
    }
}

function saveChatMessage(text, sender) {
    try {
        const history = JSON.parse(localStorage.getItem(CHAT_STORAGE_KEY) || '[]');
        history.push({ text, sender, timestamp: Date.now() });
        localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(history));
    } catch (e) {
        console.error('Error saving chat message:', e);
    }
}

function addMessageToDOM(text, sender, isTyping = false) {
    if (!chatMessages) return null;

    const messageDiv = document.createElement('div');
    messageDiv.className = `message ${sender}`;

    if (isTyping) {
        messageDiv.innerHTML = `
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display: inline-block; vertical-align: middle; margin-right: 8px; animation: spin 1s linear infinite;">
                        <circle cx="12" cy="12" r="10"></circle>
                        <polyline points="12 6 12 12 16 14"></polyline>
                    </svg>
                    ${text}
                `;
    } else {
        messageDiv.textContent = text;
    }

    chatMessages.appendChild(messageDiv);
    chatMessages.scrollTop = chatMessages.scrollHeight;
    return messageDiv;
}

loadChatHistory();

if (chatButton && chatWindow) {
    chatButton.addEventListener('click', () => {
        const isVisible = chatWindow.classList.contains('active');
        if (isVisible) {
            chatWindow.classList.remove('active');
        } else {
            chatWindow.classList.add('active');
            setTimeout(() => {
                if (chatInput) chatInput.focus();
            }, 200);
        }
    });
}

if (closeChat && chatWindow) {
    closeChat.addEventListener('click', () => {
        chatWindow.classList.remove('active');
    });
}

function sendMessage() {
    if (!chatInput || !chatMessages) return;

    const message = chatInput.value.trim();
    if (message === '') return;

    addMessageToDOM(message, 'user', false);
    saveChatMessage(message, 'user');
    chatInput.value = '';

    const typingIndicator = addMessageToDOM('Thinking...', 'bot', true);

    getAIResponse(message).then(response => {
        if (typingIndicator && typingIndicator.parentNode) {
            chatMessages.removeChild(typingIndicator);
        }
        addMessageToDOM(response, 'bot', false);
        saveChatMessage(response, 'bot');
    }).catch(error => {
        if (typingIndicator && typingIndicator.parentNode) {
            chatMessages.removeChild(typingIndicator);
        }
        const errorMsg = 'I apologize, but I encountered an error. Please try again.';
        addMessageToDOM(errorMsg, 'bot', false);
        saveChatMessage(errorMsg, 'bot');
        console.error('Chatbot error:', error);
    });
}

if (sendButton) {
    sendButton.addEventListener('click', sendMessage);
}

if (chatInput) {
    chatInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendMessage();
        }
    });
}

async function getAIResponse(message) {
    try {
        const API_KEY = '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';

        const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${API_KEY}`,
                'HTTP-Referer': window.location.origin,
                'X-Title': 'Solynx'
            },
            body: JSON.stringify({
                model: 'google/gemma-3-27b-it:free',
                messages: [
                    {
                        role: 'system',
                        content: 'You are Solynx Assistant, a knowledgeable and friendly expert in solar energy solutions. Provide helpful, concise answers about solar panels, installation, costs, benefits, maintenance, and energy efficiency. Keep responses under 60 words and be encouraging about renewable energy. If asked about unrelated topics, politely redirect to solar energy topics.'
                    },
                    {
                        role: 'user',
                        content: message
                    }
                ],
                max_tokens: 200,
                temperature: 0.7
            })
        });

        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const data = await response.json();

        if (data && data.choices && data.choices[0] && data.choices[0].message) {
            return data.choices[0].message.content.trim();
        } else {
            return 'I\'m here to help with all your solar energy questions! What would you like to know?';
        }
    } catch (error) {
        console.error('Error fetching AI response:', error);
        throw error;
    }
}
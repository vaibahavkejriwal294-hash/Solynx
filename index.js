// Navbar scroll effect
        const navbar = document.getElementById('navbar');
        window.addEventListener('scroll', () => {
            if (window.scrollY > 50) {
                navbar.classList.add('scrolled');
            } else {
                navbar.classList.remove('scrolled');
            }
        });

        // Theme Toggle with Automatic Day/Night Detection
        const themeToggle = document.getElementById('themeToggle');
        const body = document.body;

        function updateThemeIcon() {
            const isLightMode = body.classList.contains('light-mode');
            const sunIcon = '<svg id="theme-toggle-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>';
            const moonIcon = '<svg id="theme-toggle-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>';
            themeToggle.innerHTML = isLightMode ? sunIcon : moonIcon;
        }

        // Automatic theme based on time of day in user's location
        function setThemeBasedOnTime() {
            try {
                const now = new Date();
                const hour = now.getHours();
                
                // Day: 6 AM to 7 PM (light mode)
                // Night: 7 PM to 6 AM (dark mode)
                const isDayTime = hour >= 6 && hour < 19;
                
                if (isDayTime) {
                    body.classList.add('light-mode');
                } else {
                    body.classList.remove('light-mode');
                }
                updateThemeIcon();
            } catch (e) {
                console.error('Error setting automatic theme:', e);
                // Default to dark mode on error
                body.classList.remove('light-mode');
                updateThemeIcon();
            }
        }

        // Set initial theme based on time
        setThemeBasedOnTime();

        // Update theme every hour
        setInterval(setThemeBasedOnTime, 3600000); // 1 hour in milliseconds

        // Manual toggle still works
        themeToggle.addEventListener('click', () => {
            body.classList.toggle('light-mode');
            updateThemeIcon();
        });

        // Hamburger Menu
        const hamburger = document.getElementById('hamburger');
        const navLinks = document.getElementById('navLinks');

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

        // Three.js Solar Scene
        const container = document.getElementById('canvas-container');
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        
        renderer.setSize(window.innerWidth, window.innerHeight);
        renderer.setClearColor(0x000000, 0);
        container.appendChild(renderer.domElement);

        const sunGeometry = new THREE.SphereGeometry(1.8, 64, 64);
        const sunMaterial = new THREE.MeshBasicMaterial({
            color: 0xf59e0b,
            transparent: true,
            opacity: 0.9
        });
        const sun = new THREE.Mesh(sunGeometry, sunMaterial);
        scene.add(sun);

        const glowLayers = [
            { size: 2.2, opacity: 0.3, color: 0xfbbf24 },
            { size: 2.8, opacity: 0.15, color: 0xfcd34d },
            { size: 3.5, opacity: 0.08, color: 0xfde68a }
        ];

        glowLayers.forEach(layer => {
            const glowGeometry = new THREE.SphereGeometry(layer.size, 32, 32);
            const glowMaterial = new THREE.MeshBasicMaterial({
                color: layer.color,
                transparent: true,
                opacity: layer.opacity
            });
            const glow = new THREE.Mesh(glowGeometry, glowMaterial);
            scene.add(glow);
        });

        const ambientLight = new THREE.AmbientLight(0xfbbf24, 0.3);
        scene.add(ambientLight);

        const sunLight = new THREE.PointLight(0xf59e0b, 2, 100);
        sunLight.position.set(0, 0, 0);
        scene.add(sunLight);

        const panelGroup = new THREE.Group();
        const panels = [];
        const panelCount = 6;
        const radius = 8;

        for (let i = 0; i < panelCount; i++) {
            const angle = (i / panelCount) * Math.PI * 2;
            
            const panelGeometry = new THREE.PlaneGeometry(2.5, 1.8, 1, 1);
            const panelMaterial = new THREE.MeshBasicMaterial({
                color: 0x1e293b,
                transparent: true,
                opacity: 0.9,
                side: THREE.DoubleSide
            });
            const panel = new THREE.Mesh(panelGeometry, panelMaterial);
            
            const edgeGeometry = new THREE.EdgesGeometry(panelGeometry);
            const edgeMaterial = new THREE.LineBasicMaterial({ 
                color: 0x3b82f6,
                transparent: true,
                opacity: 0.6
            });
            const edges = new THREE.LineSegments(edgeGeometry, edgeMaterial);
            panel.add(edges);
            
            const x = Math.cos(angle) * radius;
            const z = Math.sin(angle) * radius;
            const y = Math.sin(angle * 3) * 0.5;
            
            panel.position.set(x, y, z);
            panel.lookAt(0, 0, 0);
            
            panelGroup.add(panel);
            panels.push({ mesh: panel, edges: edges, angle: angle });
        }

        scene.add(panelGroup);
        
        const particleGeometry = new THREE.BufferGeometry();
        const particleCount = 100;
        const positions = new Float32Array(particleCount * 3);
        
        for (let i = 0; i < particleCount * 3; i += 3) {
            positions[i] = (Math.random() - 0.5) * 30;
            positions[i + 1] = (Math.random() - 0.5) * 30;
            positions[i + 2] = (Math.random() - 0.5) * 30;
        }
        
        particleGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        const particleMaterial = new THREE.PointsMaterial({
            color: 0xfbbf24,
            size: 0.15,
            transparent: true,
            opacity: 0.6
        });
        const particles = new THREE.Points(particleGeometry, particleMaterial);
        scene.add(particles);

        camera.position.z = 18;
        camera.position.y = 3;

        let mouseX = 0;
        let mouseY = 0;
        let targetX = 0;
        let targetY = 0;

        document.addEventListener('mousemove', (e) => {
            mouseX = (e.clientX / window.innerWidth) * 2 - 1;
            mouseY = -(e.clientY / window.innerHeight) * 2 + 1;
        });

        let time = 0;
        function animate() {
            requestAnimationFrame(animate);
            time += 0.01;
            
            sun.rotation.y += 0.001;
            const pulse = 1 + Math.sin(time * 0.5) * 0.05;
            sun.scale.setScalar(pulse);
            
            scene.children.forEach((child, index) => {
                if (child.geometry && child.geometry.type === 'SphereGeometry' && child !== sun) {
                    child.rotation.y -= 0.0005 * index;
                    child.rotation.x += 0.0003 * index;
                }
            });
            
            panelGroup.rotation.y += 0.002;
            
            panels.forEach((panelObj, i) => {
                const offset = i * 0.5;
                panelObj.mesh.rotation.z = Math.sin(time + offset) * 0.05;
                
                const glowIntensity = 0.4 + Math.sin(time * 2 + offset) * 0.2;
                panelObj.edges.material.opacity = glowIntensity;
            });
            
            particles.rotation.y += 0.0005;
            
            targetX += (mouseX * 0.3 - targetX) * 0.05;
            targetY += (mouseY * 0.2 - targetY) * 0.05;
            
            scene.rotation.y = targetX;
            scene.rotation.x = targetY;
            
            renderer.render(scene, camera);
        }
        animate();

        window.addEventListener('resize', () => {
            camera.aspect = window.innerWidth / window.innerHeight;
            camera.updateProjectionMatrix();
            renderer.setSize(window.innerWidth, window.innerHeight);
        });

        // Smooth scroll
        document.querySelectorAll('a[href^="#"]').forEach(anchor => {
            anchor.addEventListener('click', function (e) {
                e.preventDefault();
                const target = document.querySelector(this.getAttribute('href'));
                if (target) {
                    target.scrollIntoView({
                        behavior: 'smooth',
                        block: 'start'
                    });
                }
            });
        });

        // Chatbot functionality
        const chatButton = document.getElementById('chatbot-button');
        const chatWindow = document.getElementById('chat-window');
        const closeChat = document.getElementById('close-chat');
        const chatMessages = document.getElementById('chat-messages');
        const chatInput = document.getElementById('chat-input');
        const sendButton = document.getElementById('send-button');
        const CHAT_STORAGE_KEY = 'solarai_chat_history';

        function loadChatHistory() {
            try {
                const history = localStorage.getItem(CHAT_STORAGE_KEY);
                if (history) {
                    const messages = JSON.parse(history);
                    chatMessages.innerHTML = '';
                    messages.forEach(msg => {
                        addMessageToDOM(msg.text, msg.sender, false);
                    });
                } else {
                    const welcomeMsg = "Hello! I'm your Solivion assistant. How can I help you explore solar energy solutions today?";
                    addMessageToDOM(welcomeMsg, 'bot', false);
                }
            } catch (e) {
                console.error('Error loading chat history:', e);
                const welcomeMsg = "Hello! I'm your SolarAI assistant. How can I help you explore solar energy solutions today?";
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

        chatButton.addEventListener('click', () => {
            const isVisible = chatWindow.classList.contains('active');
            if (isVisible) {
                chatWindow.classList.remove('active');
            } else {
                chatWindow.classList.add('active');
                setTimeout(() => chatInput.focus(), 200);
            }
        });

        closeChat.addEventListener('click', () => {
            chatWindow.classList.remove('active');
        });

        function sendMessage() {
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

        sendButton.addEventListener('click', sendMessage);

        chatInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendMessage();
            }
        });

        async function getAIResponse(message) {
            try {
                const API_KEY = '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';
                
                const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${API_KEY}`,
                        'HTTP-Referer': window.location.origin,
                        'X-Title': 'Solivion'
                    },
                    body: JSON.stringify({
                        model: 'google/gemma-3-27b-it:free',
                        messages: [
                            {
                                role: 'system',
                                content: 'You are Solivion Assistant, a knowledgeable and friendly expert in solar energy solutions. Provide helpful, concise answers about solar panels, installation, costs, benefits, maintenance, and energy efficiency. Keep responses under 60 words and be encouraging about renewable energy. If asked about unrelated topics, politely redirect to solar energy topics.'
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

        // Scroll indicator
        const scrollIndicator = document.querySelector('.scroll-indicator');
        if (scrollIndicator) {
            scrollIndicator.addEventListener('click', () => {
                document.querySelector('#features').scrollIntoView({
                    behavior: 'smooth'
                });
            });

            window.addEventListener('scroll', () => {
                if (window.scrollY > 100) {
                    scrollIndicator.style.opacity = '0';
                } else {
                    scrollIndicator.style.opacity = '0.6';
                }
            });
        }

        // Admin section functionality
        const adminSection = document.getElementById('admin-section');
        const exportContactsBtn = document.getElementById('export-contacts');
        const viewContactsBtn = document.getElementById('view-contacts');
        const contactsDisplay = document.getElementById('contacts-display');
        const CONTACTS_STORAGE_KEY = 'solarai_contacts';

        function getContacts() {
            try {
                const contacts = localStorage.getItem(CONTACTS_STORAGE_KEY);
                return contacts ? JSON.parse(contacts) : [];
            } catch (e) {
                console.error('Error reading contacts:', e);
                return [];
            }
        }

        function escapeHtml(text) {
            const div = document.createElement('div');
            div.textContent = text;
            return div.innerHTML;
        }

        // Admin key sequence (Ctrl+Shift+A)
        const keysPressed = {};
        document.addEventListener('keydown', (e) => {
            keysPressed[e.key] = true;
            if (keysPressed['Control'] && keysPressed['Shift'] && keysPressed['a']) {
                adminSection.style.display = adminSection.style.display === 'none' ? 'block' : 'none';
            }
        });

        document.addEventListener('keyup', (e) => {
            delete keysPressed[e.key];
        });

        if (exportContactsBtn) {
            exportContactsBtn.addEventListener('click', () => {
                const contacts = getContacts();
                if (contacts.length === 0) {
                    alert('No contacts to export.');
                    return;
                }

                const dataStr = JSON.stringify(contacts, null, 2);
                const dataBlob = new Blob([dataStr], { type: 'application/json' });
                const url = URL.createObjectURL(dataBlob);
                const link = document.createElement('a');
                link.href = url;
                link.download = `solarai-contacts-${new Date().toISOString().split('T')[0]}.json`;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                URL.revokeObjectURL(url);
            });
        }

        if (viewContactsBtn) {
            viewContactsBtn.addEventListener('click', () => {
                const contacts = getContacts();
                
                if (contacts.length === 0) {
                    contactsDisplay.innerHTML = '<p style="text-align: center; color: var(--text-secondary); padding: 20px;">No contacts stored yet.</p>';
                    contactsDisplay.style.display = 'block';
                    return;
                }

                const sortedContacts = [...contacts].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

                let html = '<div class="contacts-table"><table><thead><tr><th>Date</th><th>Name</th><th>Email</th><th>Phone</th><th>Message</th></tr></thead><tbody>';

                sortedContacts.forEach(contact => {
                    const date = new Date(contact.timestamp).toLocaleString();
                    html += `
                        <tr>
                            <td>${date}</td>
                            <td>${escapeHtml(contact.name)}</td>
                            <td>${escapeHtml(contact.email)}</td>
                            <td>${escapeHtml(contact.phone || 'N/A')}</td>
                            <td>${escapeHtml(contact.message.substring(0, 100))}${contact.message.length > 100 ? '...' : ''}</td>
                        </tr>
                    `;
                });

                html += '</tbody></table></div>';
                contactsDisplay.innerHTML = html;
                contactsDisplay.style.display = 'block';
                
                contactsDisplay.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            });
        }
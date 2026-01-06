// --- Configuration ---
let confidenceThreshold = 0.50;
let breakDurationMinutes = 5; // Default break time
const TARGET_CLASS = 'cell phone';

// --- State Variables ---
let model = undefined;
let isDetecting = false;
let isAlarmPlaying = false;
let focusSeconds = 0;
let focusInterval = null;
let lastFrameTime = 0; // To track time accurately
let lastPhoneState = false; // Tracks if phone was seen in previous frame
let breakTimer = null;
let video = document.getElementById('video');
let canvas = document.getElementById('canvas');
let ctx = canvas.getContext('2d');
let statusText = document.getElementById('status');
let currentScore = parseInt(localStorage.getItem('focusScore')) || 0;
let dailyData = JSON.parse(localStorage.getItem('focusDailyData')) || {};
const POINTS_PER_MINUTE = 10;
const PENALTY_PER_DISTRACTION = 50;
let requestID;

// --- Audio System ---
let alarmSound = new Audio('alarm.mp3');
alarmSound.loop = true;

// --- Settings Functions ---
function toggleSettings() {
    const modal = document.getElementById('settingsModal');
    const overlay = document.getElementById('modalOverlay');
    const isVisible = modal.style.display === 'block';

    modal.style.display = isVisible ? 'none' : 'block';
    overlay.style.display = isVisible ? 'none' : 'block';
}

// --- NEW: Log Functions ---
function toggleLogs() {
    const panel = document.getElementById('logPanel');
    panel.style.display = (panel.style.display === 'block') ? 'none' : 'block';
}

function addLogEntry(message, type) {
    const list = document.getElementById('logList');

    // Remove "No logs yet" msg if it exists
    if (list.children[0] && list.children[0].innerText.includes("No logs")) {
        list.innerHTML = "";
    }

    const now = new Date();
    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

    const entry = document.createElement('div');
    entry.className = "log-entry";

    // Create inner HTML based on type
    const colorClass = type === 'detected' ? 'log-red' : 'log-green';
    const icon = type === 'detected' ? '🚫' : '✅';

    entry.innerHTML = `
        <span class="${colorClass}">${icon} ${message}</span>
        <span class="log-time">${timeStr}</span>
    `;

    // Add to top of list
    list.insertBefore(entry, list.firstChild);
}

function updateSensitivity(val) {
    confidenceThreshold = val / 100;
    document.getElementById('sensValue').innerText = val + "%";
}

// NEW: Update break time variable
function updateBreakTime(val) {
    if (val < 1) val = 1; // Minimum 1 minute
    breakDurationMinutes = val;
}

function uploadAlarm(input) {
    if (input.files && input.files[0]) {
        const file = input.files[0];
        const fileURL = URL.createObjectURL(file);
        alarmSound.src = fileURL;
        document.getElementById('fileName').innerText = "Using: " + file.name;
        const testAudio = new Audio(fileURL);
        testAudio.play();
        setTimeout(() => testAudio.pause(), 1000);
    }
}

// --- Break Mode Logic ---
function startBreak() {
    stopApp(); // Stop detection first

    // Convert user minutes to seconds
    let duration = breakDurationMinutes * 60;

    const btn = document.getElementById('breakBtn');
    const startBtn = document.getElementById('startBtn');

    btn.disabled = true;
    startBtn.disabled = true;
    statusText.className = "status-text status-break";

    // Timer Loop
    breakTimer = setInterval(() => {
        let minutes = Math.floor(duration / 60);
        let seconds = duration % 60;
        seconds = seconds < 10 ? '0' + seconds : seconds;

        statusText.innerText = `☕ Break: ${minutes}:${seconds}`;

        if (duration <= 0) {
            clearInterval(breakTimer);
            statusText.innerText = "Break Over! Press Start.";
            statusText.className = "status-text";
            btn.disabled = false;
            startBtn.disabled = false;

            // Alert break is over
            alarmSound.play();
            setTimeout(() => alarmSound.pause(), 2000);
        }
        duration--;
    }, 1000);
}

// --- NEW: Focus Timer Logic ---
function startFocusTimer() {
    if (!focusInterval) {
        focusInterval = setInterval(() => {
            if (!isAlarmPlaying && isDetecting) { // Only count if no alarm & detecting
                focusSeconds++;
                updateTimerDisplay();
                // NEW: Save daily progress every second
                saveDailyProgress();
                // NEW: Give +10 points every 60 seconds (1 minute)
                if (focusSeconds % 60 === 0) {
                    updateScore(POINTS_PER_MINUTE);
                }
            }
        }, 1000);
    }
}

function stopFocusTimer() {
    if (focusInterval) {
        clearInterval(focusInterval);
        focusInterval = null;
    }
}

function updateTimerDisplay() {
    const minutes = Math.floor(focusSeconds / 60);
    const seconds = focusSeconds % 60;
    const display =
        (minutes < 10 ? "0" + minutes : minutes) + ":" +
        (seconds < 10 ? "0" + seconds : seconds);

    const timerEl = document.getElementById('timerDisplay');
    const badgeEl = document.getElementById('focusTimer');

    timerEl.innerText = display;

    // Visual Feedback: Turn Green if focused > 1 min
    if (focusSeconds > 60) {
        badgeEl.style.color = "var(--success)";
    }
}

// --- Standard Logic ---
function playAlarm() {
    if (isAlarmPlaying) return;
    alarmSound.play().catch(e => console.log(e));
    isAlarmPlaying = true;
}

function stopAlarm() {
    if (isAlarmPlaying) {
        alarmSound.pause();
        alarmSound.currentTime = 0;
        isAlarmPlaying = false;
    }
}

async function loadModel() {
    document.getElementById('loader').style.display = 'flex';
    statusText.innerText = "Loading AI...";
    model = await cocoSsd.load();
    document.getElementById('loader').style.display = 'none';
    statusText.innerText = "Ready";
    statusText.className = "status-text status-safe";
}

async function setupCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error("Camera API not available");
    }
    const stream = await navigator.mediaDevices.getUserMedia({
        'audio': false,
        'video': { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }
    });
    video.srcObject = stream;
    return new Promise((resolve) => {
        video.onloadedmetadata = () => { resolve(video); };
    });
}

async function startApp() {
    updateScore(0); // Load saved score
    if (breakTimer) clearInterval(breakTimer);
    document.getElementById('breakBtn').disabled = false;
    document.getElementById('startBtn').disabled = true;
    document.getElementById('stopBtn').disabled = false;

    try {
        if (!model) await loadModel();
        await setupCamera();
        video.width = video.videoWidth;
        video.height = video.videoHeight;
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        detectFrame();
        // Start the timer when app starts
        startFocusTimer();
    } catch (error) {
        console.error(error);
        statusText.innerText = "Camera Error";
        document.getElementById('startBtn').disabled = false;
        document.getElementById('loader').style.display = 'none';
    }
}

function stopApp() {
    stopFocusTimer(); // Stop counting
    isDetecting = false;
    cancelAnimationFrame(requestID);
    stopAlarm();
    focusSeconds = 0;      // Reset variable to 0
    updateTimerDisplay();  // Update text to "00:00"
    if (breakTimer) clearInterval(breakTimer);

    const stream = video.srcObject;
    if (stream) {
        const tracks = stream.getTracks();
        tracks.forEach(track => track.stop());
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    statusText.innerText = "Stopped";
    statusText.className = "status-text";
    document.getElementById('startBtn').disabled = false;
    document.getElementById('stopBtn').disabled = true;
    document.getElementById('breakBtn').disabled = false;
}

async function detectFrame() {
    isDetecting = true;
    const predictions = await model.detect(video);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    let phoneDetected = false;

    predictions.forEach(prediction => {
        if (prediction.class === TARGET_CLASS && prediction.score > confidenceThreshold) {
            phoneDetected = true;
            const [x, y, width, height] = prediction.bbox;
            ctx.strokeStyle = '#ef4444';
            ctx.lineWidth = 4;
            ctx.strokeRect(x, y, width, height);
            ctx.fillStyle = '#ef4444';
            ctx.font = "bold 16px Arial";
            const text = `PHONE (${Math.round(prediction.score * 100)}%)`;
            const textWidth = ctx.measureText(text).width;
            ctx.fillRect(x, y > 25 ? y - 25 : 0, textWidth + 10, 25);
            ctx.fillStyle = '#ffffff';
            ctx.fillText(text, x + 5, y > 25 ? y - 7 : 18);
        }
    });

    // --- UPDATED: Detection Logic with Logs ---
    if (phoneDetected) {
        statusText.innerText = "⚠️ PHONE DETECTED!";
        statusText.className = "status-text status-detected";
        playAlarm();
        document.getElementById('focusTimer').style.opacity = "0.5";

        if (!lastPhoneState) {
            addLogEntry("Distracted!", "detected");
            lastPhoneState = true;

            // NEW: Deduct points for distraction
            updateScore(-PENALTY_PER_DISTRACTION);

            // Visual Flash RED on score
            const scoreBadge = document.getElementById('scoreDisplay');
            scoreBadge.style.backgroundColor = '#fee2e2'; // Light red
            scoreBadge.style.color = '#ef4444';
            setTimeout(() => {
                scoreBadge.style.backgroundColor = 'rgba(255, 255, 255, 0.95)';
                scoreBadge.style.color = '#333';
            }, 500);
        }

    } else {
        statusText.innerText = "✅ Monitoring...";
        statusText.className = "status-text status-safe";
        stopAlarm();
        document.getElementById('focusTimer').style.opacity = "1";

        // NEW LOGIC: If we just switched from DETECTED -> SAFE
        if (lastPhoneState) {
            addLogEntry("Refocused", "safe");
            lastPhoneState = false;
        }
    }

    if (isDetecting) requestID = requestAnimationFrame(detectFrame);
}

// --- NEW: Gamification scor points Logic ---

function updateScore(points) {
    currentScore += points;
    if (currentScore < 0) currentScore = 0; // No negative scores

    // Save to browser memory
    localStorage.setItem('focusScore', currentScore);

    // Update UI
    document.getElementById('scoreDisplay').innerText = `🏆 ${currentScore} pts`;
    document.getElementById('totalScoreModal').innerText = currentScore;
}

function saveDailyProgress() {
    // Get today's date key (YYYY-MM-DD)
    const today = new Date().toISOString().split('T')[0];

    if (!dailyData[today]) dailyData[today] = 0;

    // Add the 1 second that just passed (convert to minutes later)
    dailyData[today] += 1;

    localStorage.setItem('focusDailyData', JSON.stringify(dailyData));
}

function openStats() {
    document.getElementById('statsModal').style.display = 'block';
    document.getElementById('modalOverlay').style.display = 'block';
    renderChart();
}

function closeStats() {
    document.getElementById('statsModal').style.display = 'none';
    document.getElementById('modalOverlay').style.display = 'none';
}

function renderChart() {
    const chart = document.getElementById('weeklyChart');
    chart.innerHTML = ""; // Clear old

    const today = new Date();
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    // Generate last 7 days
    for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(today.getDate() - i);
        const dateKey = d.toISOString().split('T')[0];
        const dayName = days[d.getDay()];

        // Get seconds, convert to minutes
        const seconds = dailyData[dateKey] || 0;
        const minutes = Math.floor(seconds / 60);

        // Calculate height (max 120 mins = 100% height for scale)
        const height = Math.min((minutes / 120) * 100, 100);

        // Update "Today" text in modal
        if (i === 0) document.getElementById('todayTime').innerText = minutes + "m";

        // Create HTML for bar
        const barGroup = document.createElement('div');
        barGroup.className = 'chart-bar-group';
        barGroup.innerHTML = `
            <div class="chart-bar" style="height: ${height}%;" title="${minutes} mins"></div>
            <div class="chart-label">${dayName}</div>
        `;
        chart.appendChild(barGroup);
    }
}
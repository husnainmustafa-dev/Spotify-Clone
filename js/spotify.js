/* Spotify clone - jQuery version */
$(function () {
    "use strict";

    const CONFIG = {
        dataUrl: "songs.json",
        songsDir: "songs",
        icons: { play: "img/play.svg", pause: "img/pause.svg" },
        defaultCover: "img/default-cover.jpg",
        storageKey: "spotify-clone:settings",
    };

    /* State */
    const state = {
        albums: [],
        album: null,
        queue: [],
        index: -1,
        shuffle: false,
        repeat: "off",
        volume: 1,
        muted: false,
    };

    const audio = new Audio();
    audio.preload = "metadata";
    const $audio = $(audio);

    /* DOM (all jQuery objects) */
    const el = {
        cards: $("#cards"), songList: $("#songList"), libraryTitle: $("#libraryTitle"),
        empty: $("#emptyState"), search: $("#searchInput"),
        play: $("#play"), playIcon: $("#playIcon"), prev: $("#previous"), next: $("#next"),
        shuffle: $("#shuffle"), repeat: $("#repeat"), repeatOne: $("#repeatOne"),
        title: $("#songTitle"), artist: $("#songArtist"),
        cur: $("#currentTime"), dur: $("#duration"),
        seek: $("#seekbar"), fill: $("#seekFill"), thumb: $("#seekThumb"),
        volume: $("#volume"), mute: $("#mute"), toast: $("#toast"),
        sidebar: $("#sidebar"), overlay: $("#overlay"), openMenu: $("#openMenu"), closeMenu: $("#closeMenu"),
    };

    /* Helpers */
    const formatTime = (s) => {
        if (!Number.isFinite(s) || s < 0) return "00:00";
        const m = Math.floor(s / 60);
        return `${String(m).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
    };
    const stripExt = (name) => name.replace(/\.[^/.]+$/, "");
    const songUrl = (folder, file) => `${CONFIG.songsDir}/${encodeURIComponent(folder)}/${encodeURIComponent(file)}`;

    let toastTimer;
    function toast(message) {
        el.toast.text(message).addClass("show");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.toast.removeClass("show"), 2800);
    }

    /* Settings (persisted) */
    function loadSettings() {
        try {
            const saved = JSON.parse(localStorage.getItem(CONFIG.storageKey) || "{}");
            if (typeof saved.volume === "number") state.volume = Math.min(1, Math.max(0, saved.volume));
            if (typeof saved.shuffle === "boolean") state.shuffle = saved.shuffle;
            if (["off", "all", "one"].includes(saved.repeat)) state.repeat = saved.repeat;
            if (typeof saved.muted === "boolean") state.muted = saved.muted;
        } catch (e) { /* ignore corrupted storage */ }
    }
    function saveSettings() {
        try {
            const { volume, shuffle, repeat, muted } = state;
            localStorage.setItem(CONFIG.storageKey, JSON.stringify({ volume, shuffle, repeat, muted }));
        } catch (e) { /* storage unavailable */ }
    }

    /* Data */
    function fetchAlbums() {
        // 1) Data loaded from js/songs-data.js (works with file:// and Live Server)
        if (Array.isArray(window.SONGS_DATA)) {
            return $.Deferred().resolve(window.SONGS_DATA).promise();
        }
        // 2) Fallback: songs.json (needs a local server)
        return $.getJSON(CONFIG.dataUrl);
    }

    /* Rendering */
    function renderAlbums(albums) {
        el.cards.empty();
        $.each(albums, function (_, album) {
            const $img = $("<img>", {
                src: `${CONFIG.songsDir}/${encodeURIComponent(album.folder)}/cover.jpg`,
                alt: `${album.title} cover`,
                loading: "lazy",
            }).one("error", function () { this.src = CONFIG.defaultCover; });

            const $card = $("<button>", {
                class: "card",
                type: "button",
                "aria-label": `Open album ${album.title}`,
            })
                .attr("data-folder", album.folder)
                .append(
                    $("<div>", { class: "card__cover" }).append(
                        $img,
                        $("<span>", { class: "play", text: "▶", "aria-hidden": "true" })
                    ),
                    $("<h2>", { text: album.title }),
                    $("<p>", { text: album.description })
                )
                .toggleClass("active", state.album?.folder === album.folder);

            el.cards.append($card);
        });
        el.empty.prop("hidden", albums.length > 0);
    }

    function renderPlaylist(songs = state.queue) {
        el.songList.empty();
        if (!songs.length) {
            el.songList.append($("<li>", { class: "empty-note", text: "No songs found." }));
            return;
        }
        $.each(songs, function (_, song) {
            const i = state.queue.indexOf(song);
            const $li = $("<li>", { tabindex: "0", role: "button" })
                .attr("data-index", i)
                .append(
                    $("<img>", { class: "invert", src: "img/music.svg", alt: "" }),
                    $("<div>", { class: "info" }).append(
                        $("<div>", { class: "song-title", text: stripExt(song.name) }),
                        $("<div>", { class: "artist", text: song.artist })
                    ),
                    $("<div>", { class: "playnow", text: "Play now" })
                );
            el.songList.append($li);
        });
        highlightCurrent();
    }

    function highlightCurrent() {
        el.songList.find("li[data-index]").each(function () {
            $(this).toggleClass("active", Number($(this).attr("data-index")) === state.index);
        });
        el.cards.find(".card").each(function () {
            $(this).toggleClass("active", $(this).attr("data-folder") === state.album?.folder);
        });
    }

    function updateNowPlaying() {
        const song = state.queue[state.index];
        el.title.text(song ? stripExt(song.name) : "Nothing playing");
        el.artist.text(song ? song.artist : "Pick a song to start");
        document.title = song ? `${stripExt(song.name)} • ${song.artist}` : "Spotify - Web Player: Music for everyone";

        if ("mediaSession" in navigator && song) {
            navigator.mediaSession.metadata = new MediaMetadata({
                title: stripExt(song.name), artist: song.artist, album: state.album?.title || "",
            });
        }
    }

    function updatePlayState() {
        const playing = !audio.paused;
        el.playIcon.attr("src", playing ? CONFIG.icons.pause : CONFIG.icons.play);
        el.play.attr("aria-label", playing ? "Pause" : "Play");
    }

    function updateModeButtons() {
        el.shuffle.attr({
            "aria-pressed": String(state.shuffle),
            "aria-label": `Shuffle ${state.shuffle ? "on" : "off"}`,
        });
        el.repeat.attr({
            "aria-pressed": String(state.repeat !== "off"),
            "aria-label": `Repeat ${state.repeat}`,
        });
        el.repeatOne.prop("hidden", state.repeat !== "one");
    }

    function updateVolumeUI() {
        const v = state.muted ? 0 : state.volume;
        audio.volume = state.volume;
        audio.muted = state.muted;
        el.volume.val(Math.round(v * 100));
        el.volume[0].style.setProperty("--v", `${v * 100}%`);
        el.mute.attr("aria-label", state.muted || v === 0 ? "Unmute" : "Mute");
    }

    function updateProgress() {
        const { currentTime, duration } = audio;
        const pct = duration > 0 ? (currentTime / duration) * 100 : 0;
        el.fill.css("width", `${pct}%`);
        el.thumb.css("left", `${pct}%`);
        el.seek.attr("aria-valuenow", String(Math.round(pct)));
        el.cur.text(formatTime(currentTime));
        el.dur.text(formatTime(duration));
    }

    /* Playback */
    function loadAlbum(folder, { autoplay = false } = {}) {
        const album = state.albums.find((a) => a.folder === folder);
        if (!album) return toast("Album not found");
        state.album = album;
        state.queue = album.songs;
        state.index = -1;
        el.search.val("");
        el.libraryTitle.text(album.title);
        renderAlbums(state.albums);
        renderPlaylist();
        if (autoplay && state.queue.length) playIndex(0);
        else highlightCurrent();
    }

    async function playIndex(i, { autoplay = true } = {}) {
        const song = state.queue[i];
        if (!song) return;
        state.index = i;
        audio.src = songUrl(state.album.folder, song.name);
        updateNowPlaying();
        highlightCurrent();
        updateProgress();
        if (!autoplay) return updatePlayState();
        try {
            await audio.play();
        } catch (err) {
            if (err.name !== "AbortError") toast("Could not play this song");
        }
        updatePlayState();
    }

    function togglePlay() {
        if (!state.queue.length) return toast("Select an album first");
        if (state.index === -1) return playIndex(0);
        if (audio.paused) audio.play().catch(() => toast("Could not play this song"));
        else audio.pause();
    }

    function nextIndex(auto = false) {
        const n = state.queue.length;
        if (!n) return -1;
        if (state.shuffle && n > 1) {
            let r;
            do { r = Math.floor(Math.random() * n); } while (r === state.index);
            return r;
        }
        const next = state.index + 1;
        if (next < n) return next;
        return state.repeat === "all" || !auto ? 0 : -1;
    }

    function playNext(auto = false) {
        const i = nextIndex(auto);
        if (i === -1) { audio.pause(); audio.currentTime = 0; return updatePlayState(); }
        playIndex(i);
    }

    function playPrevious() {
        if (audio.currentTime > 3) { audio.currentTime = 0; return; }
        const n = state.queue.length;
        if (n) playIndex((state.index - 1 + n) % n);
    }

    /* Seeking */
    function seekFromPointer(e) {
        if (!(audio.duration > 0)) return;
        const rect = el.seek[0].getBoundingClientRect();
        const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
        audio.currentTime = audio.duration * pct;
        updateProgress();
    }

    function initSeekbar() {
        let dragging = false;
        el.seek
            .on("pointerdown", function (e) {
                dragging = true;
                this.setPointerCapture(e.originalEvent.pointerId);
                seekFromPointer(e.originalEvent);
            })
            .on("pointermove", function (e) { if (dragging) seekFromPointer(e.originalEvent); })
            .on("pointerup pointercancel", function () { dragging = false; })
            .on("keydown", function (e) {
                if (e.key === "ArrowRight") audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 5);
                if (e.key === "ArrowLeft") audio.currentTime = Math.max(0, audio.currentTime - 5);
            });
    }

    /* Search */
    function handleSearch() {
        const q = String(el.search.val()).trim().toLowerCase();
        const albums = !q ? state.albums : state.albums.filter((a) =>
            `${a.title} ${a.description}`.toLowerCase().includes(q) ||
            a.songs.some((s) => `${s.name} ${s.artist}`.toLowerCase().includes(q)));
        renderAlbums(albums);

        const songs = !q ? state.queue : state.queue.filter((s) => `${s.name} ${s.artist}`.toLowerCase().includes(q));
        renderPlaylist(songs);
    }

    /* Mobile drawer */
    function setDrawer(open) {
        el.sidebar.toggleClass("open", open);
        el.overlay.prop("hidden", !open);
        el.openMenu.attr("aria-expanded", String(open));
    }

    /* Events */
    function bindEvents() {
        // Albums & songs (delegated events)
        el.cards.on("click", ".card", function () {
            loadAlbum($(this).attr("data-folder"), { autoplay: true });
            if (window.innerWidth <= 800) setDrawer(true);
        });

        const playFromList = ($li) => {
            if ($li.length && $li.attr("data-index") !== undefined) {
                playIndex(Number($li.attr("data-index")));
                setDrawer(false);
            }
        };
        el.songList.on("click", "li", function () { playFromList($(this)); });
        el.songList.on("keydown", "li", function (e) {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); playFromList($(this)); }
        });

        // Transport
        el.play.on("click", togglePlay);
        el.next.on("click", () => playNext());
        el.prev.on("click", playPrevious);
        el.shuffle.on("click", () => { state.shuffle = !state.shuffle; updateModeButtons(); saveSettings(); });
        el.repeat.on("click", () => {
            state.repeat = { off: "all", all: "one", one: "off" }[state.repeat];
            updateModeButtons(); saveSettings();
        });

        // Volume
        el.volume.on("input", () => {
            state.volume = el.volume.val() / 100;
            state.muted = state.volume === 0;
            updateVolumeUI(); saveSettings();
        });
        el.mute.on("click", () => { state.muted = !state.muted; updateVolumeUI(); saveSettings(); });

        // Audio events
        $audio.on("timeupdate loadedmetadata", updateProgress);
        $audio.on("play pause", updatePlayState);
        $audio.on("ended", () => {
            if (state.repeat === "one") { audio.currentTime = 0; audio.play(); }
            else playNext(true);
        });
        $audio.on("error", () => {
            if (!audio.getAttribute("src")) return;
            toast("Song file not found or unsupported");
            updatePlayState();
        });

        // Search
        el.search.on("input", handleSearch);

        // Drawer
        el.openMenu.on("click", () => setDrawer(true));
        el.closeMenu.on("click", () => setDrawer(false));
        el.overlay.on("click", () => setDrawer(false));

        // Keyboard shortcuts (ignored while typing)
        $(document).on("keydown", function (e) {
            if (e.key === "Escape") return setDrawer(false);
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            const $target = $(e.target);
            if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || $target.closest("[role=button],[role=slider],button").length) {
                if (e.key !== "m" && e.key !== "M") return;
            }
            switch (e.key.toLowerCase()) {
                case " ": e.preventDefault(); togglePlay(); break;
                case "n": playNext(); break;
                case "p": playPrevious(); break;
                case "s": el.shuffle.trigger("click"); break;
                case "r": el.repeat.trigger("click"); break;
                case "m": el.mute.trigger("click"); break;
                case "arrowup": state.volume = Math.min(1, state.volume + 0.05); state.muted = false; updateVolumeUI(); saveSettings(); break;
                case "arrowdown": state.volume = Math.max(0, state.volume - 0.05); updateVolumeUI(); saveSettings(); break;
            }
        });

        // Hardware / lock-screen media keys
        if ("mediaSession" in navigator) {
            navigator.mediaSession.setActionHandler("play", togglePlay);
            navigator.mediaSession.setActionHandler("pause", togglePlay);
            navigator.mediaSession.setActionHandler("previoustrack", playPrevious);
            navigator.mediaSession.setActionHandler("nexttrack", () => playNext());
        }
    }

    /* Init */
    function init() {
        loadSettings();
        updateModeButtons();
        updateVolumeUI();
        bindEvents();
        initSeekbar();

        fetchAlbums()
            .done(function (albums) {
                state.albums = albums;
                if (!state.albums.length) { el.empty.prop("hidden", false); return; }
                loadAlbum(state.albums[0].folder);
            })
            .fail(function (xhr, status, err) {
                console.error(`Could not load ${CONFIG.dataUrl}:`, status, err);
                el.cards.empty().append($("<p>", {
                    class: "empty",
                    text: "Could not load music. Run the project with a local server (e.g. VS Code Live Server).",
                }));
                toast("Failed to load songs.json");
            });
    }

    init();
});
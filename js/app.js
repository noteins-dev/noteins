// js/app.js
import * as api from "./api.js";
import { STORAGE_BUCKETS } from "./config.js";

const CARD_COLOR_PALETTE = [
    { name: "Default", hex: "" },
    { name: "Sky", hex: "#DBEAFE" },
    { name: "Warm", hex: "#FEF3C7" },
    { name: "Mint", hex: "#DCFCE7" },
    { name: "Rose", hex: "#FCE7F3" },
    { name: "Slate", hex: "#1E293B" }
];

let state = {
    users: [],
    notes: [],
    boards: [],
    draftsByUser: JSON.parse(localStorage.getItem("noteins_pub_drafts")) || {},
    currentUserId: null,
    authMode: "login",
    feedMode: "explore",
    searchQuery: "",
    selectedTag: null,
    activeNoteId: null,
    replyingToCommentId: null,
    viewingProfileId: null,
    profileTab: "notes",
    openedBoardId: null,
    savingNoteId: null,
    newBoardIsPublic: true,
    newBoardColor: "#DBEAFE",
    editingBoardId: null,
    editBoardIsPublic: true,
    editBoardColor: "#DBEAFE",
    sharingNoteId: null,
    editorSelectedColor: "",
    editorTags: [],
    tempProfilePhoto: "",
    activeNavTab: "home",
    isDesktopSidebarOpen: true,
    isMobileSidebarOpen: false,
    isDarkMode: localStorage.getItem("noteins_pub_theme") === "dark",
    isLoading: false
};

const imageLuminanceCache = {};

function formatIndoDate(isoStr, includeYear = true) {
    if (!isoStr) return "";
    const months = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
    const d = new Date(isoStr);
    return includeYear
        ? `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`
        : `${d.getDate()} ${months[d.getMonth()]}`;
}

function saveDraftsLocal() {
    localStorage.setItem("noteins_pub_drafts", JSON.stringify(state.draftsByUser));
}

function getCurrentUser() {
    return state.users.find(u => u.id === state.currentUserId) || null;
}

function getUserById(id) {
    return state.users.find(u => u.id === id) || {
        id,
        name: "Pengguna",
        username: "user",
        followers: [],
        following: [],
        photoUrl: ""
    };
}

function showToast(msg) {
    const el = document.getElementById("toast-banner");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.add("hidden"), 2400);
}

// ==========================================
// SINKRONISASI DATA DARI SUPABASE
// ==========================================
async function syncFromSupabase() {
    try {
        state.isLoading = true;
        const [sessionUser, raw] = await Promise.all([
            api.getSessionUser(),
            api.fetchAllAppData()
        ]);

        state.currentUserId = sessionUser ? sessionUser.id : null;

        // Map Profiles + Followers/Following
        state.users = raw.profiles.map(p => ({
            id: p.id,
            name: p.name,
            username: p.username,
            bio: p.bio || "",
            photoUrl: p.photo_url || "",
            followers: raw.follows.filter(f => f.following_id === p.id).map(f => f.follower_id),
            following: raw.follows.filter(f => f.follower_id === p.id).map(f => f.following_id)
        }));

        // Map Comments & Nested Replies
        const topCommentsByNote = {};
        const repliesByParent = {};

        raw.comments.forEach(c => {
            const mapped = {
                id: c.id,
                userId: c.user_id,
                text: c.content,
                date: formatIndoDate(c.created_at, false),
                replies: []
            };
            if (c.parent_id) {
                repliesByParent[c.parent_id] = repliesByParent[c.parent_id] || [];
                repliesByParent[c.parent_id].push(mapped);
            } else {
                topCommentsByNote[c.note_id] = topCommentsByNote[c.note_id] || [];
                topCommentsByNote[c.note_id].push(mapped);
            }
        });

        Object.values(topCommentsByNote).forEach(list => {
            list.forEach(c => {
                c.replies = repliesByParent[c.id] || [];
            });
        });

        // Map Notes
        state.notes = raw.notes.map(n => ({
            id: n.id,
            authorId: n.author_id,
            displayDate: formatIndoDate(n.created_at, true),
            Topic: n.topic || "",
            Tags: n.tags || [],
            ColourCard: n.colour_card || "",
            Notes: n.notes_body || "",
            likes: raw.likes.filter(l => l.note_id === n.id).map(l => l.user_id),
            comments: topCommentsByNote[n.id] || []
        }));

        // Map Boards
        state.boards = raw.boards.map(b => ({
            id: b.id,
            ownerId: b.owner_id,
            name: b.name,
            color: b.color || "#DBEAFE",
            isPublic: Boolean(b.is_public),
            likes: raw.boardLikes.filter(bl => bl.board_id === b.id).map(bl => bl.user_id),
            noteIds: raw.boardNotes.filter(bn => bn.board_id === b.id).map(bn => bn.note_id)
        }));

        renderAll();
        if (state.viewingProfileId && !document.getElementById("page-profile").classList.contains("hidden")) {
            renderProfilePage(state.viewingProfileId);
        }
        if (state.activeNoteId && !document.getElementById("page-reader").classList.contains("hidden")) {
            openNoteReader(state.activeNoteId, false);
        }
    } catch (err) {
        console.error("Supabase sync error:", err);
        showToast("Gagal memuat data server");
    } finally {
        state.isLoading = false;
    }
}

// ==========================================
// THEME & NAVIGATION
// ==========================================
function initTheme() {
    if (state.isDarkMode) document.documentElement.classList.add("dark");
    else document.documentElement.classList.remove("dark");
    const lbl = document.getElementById("theme-label");
    if (lbl) lbl.textContent = state.isDarkMode ? "Dark Mode" : "Light Mode";
}

function toggleTheme() {
    state.isDarkMode = !state.isDarkMode;
    localStorage.setItem("noteins_pub_theme", state.isDarkMode ? "dark" : "light");
    initTheme();
    renderAll();
}

function enterMainApp() {
    document.getElementById("view-intro").classList.add("hidden");
    document.getElementById("app-shell").classList.remove("hidden");
    switchMainView("feed");
    setTimeout(() => updateNavBubble("home"), 60);
}

function showIntroPage() {
    closeMobileSidebar();
    document.getElementById("app-shell").classList.add("hidden");
    document.getElementById("view-intro").classList.remove("hidden");
}

function switchMainView(view) {
    document.getElementById("page-feed").classList.add("hidden");
    document.getElementById("page-profile").classList.add("hidden");
    document.getElementById("page-reader").classList.add("hidden");
    document.getElementById(`page-${view}`).classList.remove("hidden");
}

function navigateToNav(target) {
    updateNavBubble(target);
    if (target === "home") {
        switchMainView("feed");
        window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (target === "find") {
        switchMainView("feed");
        window.scrollTo({ top: 0, behavior: "smooth" });
        setTimeout(() => {
            const inp = document.getElementById("main-search-input");
            if (inp) inp.focus();
        }, 120);
    } else if (target === "profile") {
        openMyProfile();
    }
}

function toggleSidebar() {
    if (window.innerWidth < 768) {
        toggleMobileSidebar();
    } else {
        state.isDesktopSidebarOpen = !state.isDesktopSidebarOpen;
        const sidebar = document.getElementById("app-sidebar");
        const main = document.getElementById("main-content-wrapper");
        if (state.isDesktopSidebarOpen) {
            sidebar.classList.remove("md:-translate-x-full");
            sidebar.classList.add("md:translate-x-0");
            main.classList.add("md:ml-[290px]", "lg:ml-[310px]");
        } else {
            sidebar.classList.remove("md:translate-x-0");
            sidebar.classList.add("md:-translate-x-full");
            main.classList.remove("md:ml-[290px]", "lg:ml-[310px]");
        }
    }
}

function toggleMobileSidebar() {
    state.isMobileSidebarOpen ? closeMobileSidebar() : openMobileSidebar();
}

function openMobileSidebar() {
    state.isMobileSidebarOpen = true;
    const sidebar = document.getElementById("app-sidebar");
    const backdrop = document.getElementById("mobile-nav-backdrop");
    sidebar.classList.remove("translate-x-full");
    sidebar.classList.add("translate-x-0");
    backdrop.classList.remove("hidden");
    requestAnimationFrame(() => {
        backdrop.classList.remove("opacity-0");
        backdrop.classList.add("opacity-100");
    });
}

function closeMobileSidebar() {
    state.isMobileSidebarOpen = false;
    const sidebar = document.getElementById("app-sidebar");
    const backdrop = document.getElementById("mobile-nav-backdrop");
    if (window.innerWidth < 768) {
        sidebar.classList.remove("translate-x-0");
        sidebar.classList.add("translate-x-full");
    }
    backdrop.classList.remove("opacity-100");
    backdrop.classList.add("opacity-0");
    setTimeout(() => {
        if (!state.isMobileSidebarOpen) backdrop.classList.add("hidden");
    }, 220);
}

function updateNavBubble(tabName) {
    state.activeNavTab = tabName;
    const pill = document.getElementById("mobile-nav-pill");
    const bubble = document.getElementById("nav-active-bubble");
    const buttons = document.querySelectorAll(".mobile-nav-btn");
    if (!pill || !bubble) return;

    let activeBtn = null;
    buttons.forEach(btn => {
        if (btn.getAttribute("data-nav") === tabName) {
            activeBtn = btn;
            btn.classList.remove("text-gray-800", "dark:text-zinc-200");
            btn.classList.add("text-white");
        } else {
            btn.classList.remove("text-white");
            btn.classList.add("text-gray-800", "dark:text-zinc-200");
        }
    });

    if (activeBtn) {
        const pillRect = pill.getBoundingClientRect();
        const btnRect = activeBtn.getBoundingClientRect();
        if (pillRect.width > 0) {
            bubble.style.width = `${btnRect.width}px`;
            bubble.style.transform = `translateX(${btnRect.left - pillRect.left - 6}px)`;
        }
    }
}

// ==========================================
// AUTHENTICATION (SUPABASE AUTH)
// ==========================================
function renderAccountUI() {
    const me = getCurrentUser();
    const sideBox = document.getElementById("sidebar-account-box");
    const mobBox = document.getElementById("mobile-header-auth");

    if (me) {
        const avatarHtml = me.photoUrl
            ? `<img src="${escapeHtml(me.photoUrl)}" class="w-full h-full object-cover">`
            : `<span>${escapeHtml(me.name.charAt(0).toUpperCase())}</span>`;

        sideBox.innerHTML = `
            <button onclick="openMyProfile(); closeMobileSidebar();"
                    class="w-full flex items-center gap-2.5 p-2 rounded-2xl hover:bg-gray-100 dark:hover:bg-zinc-900 text-left transition cursor-pointer">
                <div class="w-8 h-8 rounded-full bg-black text-white dark:bg-white dark:text-black text-xs font-bold flex items-center justify-center overflow-hidden flex-shrink-0">
                    ${avatarHtml}
                </div>
                <div class="min-w-0 flex-1">
                    <p class="text-xs font-bold text-black dark:text-white truncate">${escapeHtml(me.name)}</p>
                    <p class="text-[11px] text-gray-500 truncate">@${escapeHtml(me.username)}</p>
                </div>
            </button>
        `;

        mobBox.innerHTML = `
            <button onclick="openMyProfile()"
                    class="w-8 h-8 rounded-full bg-black text-white dark:bg-white dark:text-black text-xs font-bold flex items-center justify-center overflow-hidden">
                ${avatarHtml}
            </button>
        `;
    } else {
        sideBox.innerHTML = `
            <button onclick="openAuthModal('login'); closeMobileSidebar();"
                    class="w-full py-2.5 rounded-full text-xs font-semibold bg-gray-100 dark:bg-zinc-900 text-black dark:text-white hover:bg-gray-200 dark:hover:bg-zinc-800 cursor-pointer">
                Masuk / Daftar Akun
            </button>
        `;
        mobBox.innerHTML = `
            <button onclick="openAuthModal('login')"
                    class="text-xs font-semibold bg-gray-100 dark:bg-zinc-900 px-3 py-1.5 rounded-full">
                Masuk
            </button>
        `;
    }
}

function openAuthModal(mode = "login") {
    switchAuthMode(mode);
    document.getElementById("auth-error").classList.add("hidden");
    openModal("auth-modal");
}

function switchAuthMode(mode) {
    state.authMode = mode;
    const regFields = document.getElementById("register-fields");
    const title = document.getElementById("auth-modal-title");
    const btn = document.getElementById("auth-submit-btn");
    const tabL = document.getElementById("auth-tab-login");
    const tabR = document.getElementById("auth-tab-register");

    if (mode === "register") {
        regFields.classList.remove("hidden");
        title.textContent = "Daftar Akun Noteins";
        btn.textContent = "Daftar Sekarang";
        tabR.className = "py-1.5 rounded-full bg-white dark:bg-zinc-950 text-black dark:text-white shadow-xs cursor-pointer";
        tabL.className = "py-1.5 rounded-full text-gray-600 dark:text-zinc-400 cursor-pointer";
    } else {
        regFields.classList.add("hidden");
        title.textContent = "Masuk ke Noteins";
        btn.textContent = "Masuk";
        tabL.className = "py-1.5 rounded-full bg-white dark:bg-zinc-950 text-black dark:text-white shadow-xs cursor-pointer";
        tabR.className = "py-1.5 rounded-full text-gray-600 dark:text-zinc-400 cursor-pointer";
    }
}

async function submitAuthForm(e) {
    e.preventDefault();
    const email = document.getElementById("auth-email").value.trim().toLowerCase();
    const password = document.getElementById("auth-password").value;
    const errEl = document.getElementById("auth-error");
    const submitBtn = document.getElementById("auth-submit-btn");

    errEl.classList.add("hidden");
    submitBtn.disabled = true;
    submitBtn.textContent = "Memproses...";

    try {
        if (state.authMode === "register") {
            const name = document.getElementById("auth-name").value.trim() || "Pengguna Baru";
            let username = document.getElementById("auth-username").value.trim().toLowerCase().replace(/[^a-z0-9_]/g, "");
            if (!username) username = "user" + Math.floor(Math.random() * 9000 + 1000);
            if (state.users.some(u => u.username === username)) {
                throw new Error("Username sudah dipakai, silakan pilih yang lain.");
            }
            await api.registerUser({ email, password, name, username });
            showToast("Akun berhasil dibuat!");
        } else {
            await api.loginUser({ email, password });
            showToast("Berhasil masuk!");
        }
        closeModal("auth-modal");
        await syncFromSupabase();
    } catch (err) {
        errEl.textContent = err.message || "Terjadi kesalahan autentikasi.";
        errEl.classList.remove("hidden");
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = state.authMode === "register" ? "Daftar Sekarang" : "Masuk";
    }
}

function openConfirmDialog(title, desc, onConfirm) {
    document.getElementById("confirm-modal-title").textContent = title;
    document.getElementById("confirm-modal-desc").textContent = desc;
    const okBtn = document.getElementById("confirm-modal-ok-btn");
    okBtn.onclick = () => {
        closeModal("confirm-action-modal");
        onConfirm();
    };
    openModal("confirm-action-modal");
}

function confirmLogout() {
    openConfirmDialog(
        "Keluar dari Akun?",
        "Kamu akan keluar dari sesi akun ini dan perlu masuk kembali untuk menulis atau menyukai notes.",
        async () => {
            await api.logoutUser();
            state.currentUserId = null;
            renderAll();
            switchMainView("feed");
            showToast("Kamu telah keluar");
        }
    );
}

// ==========================================
// VISUAL WYSIWYG NOTE EDITOR & DRAFTING
// ==========================================
function handleCreateNoteClick() {
    const me = getCurrentUser();
    if (!me) {
        openAuthModal("login");
        return;
    }
    const existingDraft = state.draftsByUser[me.id];
    if (existingDraft) {
        openModal("draft-choice-modal");
    } else {
        openFreshEditor();
    }
}

function openFreshEditor() {
    closeModal("draft-choice-modal");
    state.editorSelectedColor = "";
    state.editorTags = [];
    document.getElementById("editor-title-input").value = "";
    document.getElementById("editor-visual-area").innerHTML = "";
    document.getElementById("editor-tag-input").value = "";
    renderEditorPalette();
    renderEditorTagChips();
    openModal("editor-modal");
    setTimeout(() => document.getElementById("editor-visual-area").focus(), 80);
}

function openEditorWithDraft() {
    closeModal("draft-choice-modal");
    const me = getCurrentUser();
    const draft = me ? state.draftsByUser[me.id] : null;
    if (!draft) {
        openFreshEditor();
        return;
    }
    state.editorSelectedColor = draft.ColourCard || "";
    state.editorTags = [...(draft.Tags || [])];
    document.getElementById("editor-title-input").value = draft.Topic || "";
    document.getElementById("editor-visual-area").innerHTML = renderFormattedNotes(draft.Notes || "");
    document.getElementById("editor-tag-input").value = "";
    renderEditorPalette();
    renderEditorTagChips();
    openModal("editor-modal");
    setTimeout(() => document.getElementById("editor-visual-area").focus(), 80);
}

function renderEditorPalette() {
    const box = document.getElementById("editor-color-palette");
    box.innerHTML = CARD_COLOR_PALETTE.map(c => {
        const isSelected = state.editorSelectedColor === c.hex;
        const bgStyle = c.hex ? `background-color: ${c.hex};` : "";
        const defaultClass = c.hex ? "" : "bg-gray-200 dark:bg-zinc-700";
        const ringClass = isSelected ? "ring-2 ring-blue-600 ring-offset-2 dark:ring-offset-zinc-950 scale-110" : "opacity-85 hover:opacity-100";
        return `
            <button type="button" onclick="selectEditorColor('${c.hex}')" title="${c.name}"
                    style="${bgStyle}"
                    class="w-5 h-5 rounded-full ${defaultClass} ${ringClass} border border-black/15 transition cursor-pointer"></button>
        `;
    }).join("");
}

function selectEditorColor(hex) {
    state.editorSelectedColor = hex;
    renderEditorPalette();
}

function applyVisualFormat(type) {
    const editor = document.getElementById("editor-visual-area");
    editor.focus();

    if (type === "h1") {
        const currentBlock = document.queryCommandValue("formatBlock").toLowerCase();
        document.execCommand("formatBlock", false, currentBlock === "h2" ? "P" : "H2");
    } else if (type === "h2") {
        const currentBlock = document.queryCommandValue("formatBlock").toLowerCase();
        document.execCommand("formatBlock", false, currentBlock === "h3" ? "P" : "H3");
    } else if (type === "p") {
        document.execCommand("formatBlock", false, "P");
    } else if (type === "bold") {
        document.execCommand("bold", false, null);
    } else if (type === "ul") {
        const block = (document.queryCommandValue("formatBlock") || "").toLowerCase();
        if (block === "h2" || block === "h3" || block === "h1") {
            document.execCommand("formatBlock", false, "P");
        }
        document.execCommand("insertUnorderedList", false, null);
    } else if (type === "ol") {
        const block = (document.queryCommandValue("formatBlock") || "").toLowerCase();
        if (block === "h2" || block === "h3" || block === "h1") {
            document.execCommand("formatBlock", false, "P");
        }
        document.execCommand("insertOrderedList", false, null);
    } else if (type === "hr") {
        document.execCommand("insertHTML", false, "<hr><p><br></p>");
    }
    updateToolbarActiveStates();
}

function updateToolbarActiveStates() {
    const block = (document.queryCommandValue("formatBlock") || "").toLowerCase();
    const isBold = document.queryCommandState("bold");
    const isUl = document.queryCommandState("insertUnorderedList");
    const isOl = document.queryCommandState("insertOrderedList");

    const setActive = (id, active) => {
        const btn = document.getElementById(id);
        if (!btn) return;
        if (active) btn.classList.add("bg-white", "dark:bg-zinc-800", "text-blue-600", "dark:text-blue-400", "shadow-xs");
        else btn.classList.remove("bg-white", "dark:bg-zinc-800", "text-blue-600", "dark:text-blue-400", "shadow-xs");
    };

    setActive("tool-btn-h1", block === "h2");
    setActive("tool-btn-h2", block === "h3");
    setActive("tool-btn-p", block === "p" || block === "div" || block === "");
    setActive("tool-btn-bold", isBold);
    setActive("tool-btn-ul", isUl);
    setActive("tool-btn-ol", isOl);
}

function initVisualEditorListeners() {
    const editor = document.getElementById("editor-visual-area");
    if (!editor) return;

    try { document.execCommand("defaultParagraphSeparator", false, "p"); } catch (e) {}

    editor.addEventListener("keyup", updateToolbarActiveStates);
    editor.addEventListener("mouseup", updateToolbarActiveStates);

    editor.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
            const block = (document.queryCommandValue("formatBlock") || "").toLowerCase();
            if (block === "h2" || block === "h3") {
                setTimeout(() => {
                    document.execCommand("formatBlock", false, "P");
                    updateToolbarActiveStates();
                }, 0);
            }
        }
    });

    editor.addEventListener("paste", (e) => {
        e.preventDefault();
        const text = (e.clipboardData || window.clipboardData).getData("text/plain");
        document.execCommand("insertText", false, text);
    });

    editor.addEventListener("click", (e) => {
        const wrapper = e.target.closest(".note-img-item");
        const clickedImg = wrapper ? wrapper.querySelector("img") : (e.target.tagName === "IMG" ? e.target : null);
        if (clickedImg) {
            e.preventDefault();
            e.stopPropagation();
            openImageCropperForExisting(wrapper || clickedImg, clickedImg);
        }
    });
}

// ==========================================
// IMAGE CROPPER & RESIZER
// ==========================================
let cropState = {
    mode: "new",
    targetWrapper: null,
    origSrc: "",
    selectedSize: 100,
    aspect: "free",
    box: { x: 0, y: 0, w: 100, h: 100 },
    imgRect: { left: 0, top: 0, width: 0, height: 0 },
    dragType: null,
    startPointer: { x: 0, y: 0 },
    startBox: { x: 0, y: 0, w: 0, h: 0 }
};

function triggerNoteImageUpload() {
    document.getElementById("note-image-file-input").click();
}

function handleNoteImageFile(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    compressImageFile(file, 1200, 0.85, (dataUrl) => {
        event.target.value = "";
        openImageCropperModal({ mode: "new", targetWrapper: null, src: dataUrl, size: 100 });
    });
}

function openImageCropperForExisting(wrapperEl, imgEl) {
    const origSrc = imgEl.getAttribute("data-orig-src") || imgEl.getAttribute("src");
    const currentSize = parseInt(wrapperEl.getAttribute("data-size") || "100", 10);
    openImageCropperModal({ mode: "edit", targetWrapper: wrapperEl, src: origSrc, size: currentSize });
}

function openImageCropperModal({ mode, targetWrapper, src, size }) {
    cropState.mode = mode;
    cropState.targetWrapper = targetWrapper;
    cropState.origSrc = src;
    cropState.selectedSize = size || 100;
    cropState.aspect = "free";

    const delBtn = document.getElementById("btn-delete-editor-image");
    if (mode === "edit") delBtn.classList.remove("hidden");
    else delBtn.classList.add("hidden");

    setCropImageSize(cropState.selectedSize);
    updateCropAspectButtons("free");

    const previewImg = document.getElementById("cropper-source-img");
    previewImg.onload = () => initCropSelectionBox();
    previewImg.src = src;
    openModal("image-crop-modal");
    if (previewImg.complete) setTimeout(initCropSelectionBox, 30);
}

function initCropSelectionBox() {
    const stage = document.getElementById("cropper-stage");
    const img = document.getElementById("cropper-source-img");
    const stageRect = stage.getBoundingClientRect();
    const imgRect = img.getBoundingClientRect();

    const offsetLeft = imgRect.left - stageRect.left;
    const offsetTop = imgRect.top - stageRect.top;

    cropState.imgRect = { left: offsetLeft, top: offsetTop, width: imgRect.width, height: imgRect.height };
    cropState.box = { x: offsetLeft, y: offsetTop, w: imgRect.width, h: imgRect.height };
    renderCropSelectionBox();
}

function renderCropSelectionBox() {
    const boxEl = document.getElementById("crop-selection-box");
    boxEl.style.left = `${cropState.box.x}px`;
    boxEl.style.top = `${cropState.box.y}px`;
    boxEl.style.width = `${cropState.box.w}px`;
    boxEl.style.height = `${cropState.box.h}px`;
}

function updateCropAspectButtons(activeVal) {
    document.querySelectorAll(".crop-aspect-btn").forEach(btn => {
        const val = btn.getAttribute("data-aspect");
        const isMatch = String(activeVal) === val || (typeof activeVal === "number" && Math.abs(parseFloat(val) - activeVal) < 0.01);
        btn.className = isMatch
            ? "crop-aspect-btn px-3 py-1 rounded-full text-xs font-semibold bg-black text-white dark:bg-white dark:text-black cursor-pointer"
            : "crop-aspect-btn px-3 py-1 rounded-full text-xs font-medium bg-gray-100 dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 cursor-pointer";
    });
}

function setCropAspectRatio(ratio) {
    cropState.aspect = ratio;
    updateCropAspectButtons(ratio);
    if (ratio === "free") return;

    const ir = cropState.imgRect;
    let targetW = ir.width;
    let targetH = targetW / ratio;
    if (targetH > ir.height) {
        targetH = ir.height;
        targetW = targetH * ratio;
    }
    cropState.box = {
        x: ir.left + (ir.width - targetW) / 2,
        y: ir.top + (ir.height - targetH) / 2,
        w: targetW,
        h: targetH
    };
    renderCropSelectionBox();
}

function setCropImageSize(sizePercent) {
    cropState.selectedSize = sizePercent;
    document.querySelectorAll(".crop-size-btn").forEach(btn => {
        const s = parseInt(btn.getAttribute("data-size"), 10);
        btn.className = s === sizePercent
            ? "crop-size-btn py-1.5 rounded-xl text-xs font-semibold bg-black text-white dark:bg-white dark:text-black cursor-pointer"
            : "crop-size-btn py-1.5 rounded-xl text-xs font-medium bg-gray-100 dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 cursor-pointer";
    });
}

function initCropperPointerEvents() {
    const boxEl = document.getElementById("crop-selection-box");
    if (!boxEl) return;

    boxEl.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        const handle = e.target.getAttribute("data-handle");
        cropState.dragType = handle || "move";
        cropState.startPointer = { x: e.clientX, y: e.clientY };
        cropState.startBox = { ...cropState.box };
        boxEl.setPointerCapture(e.pointerId);
    });

    boxEl.addEventListener("pointermove", (e) => {
        if (!cropState.dragType) return;
        const dx = e.clientX - cropState.startPointer.x;
        const dy = e.clientY - cropState.startPointer.y;
        const ir = cropState.imgRect;
        const sb = cropState.startBox;
        const minSize = 36;

        if (cropState.dragType === "move") {
            cropState.box.x = Math.max(ir.left, Math.min(ir.left + ir.width - sb.w, sb.x + dx));
            cropState.box.y = Math.max(ir.top, Math.min(ir.top + ir.height - sb.h, sb.y + dy));
        } else {
            let { x, y, w, h } = sb;
            if (cropState.dragType.includes("e")) w = Math.max(minSize, Math.min(ir.left + ir.width - x, sb.w + dx));
            if (cropState.dragType.includes("s")) h = Math.max(minSize, Math.min(ir.top + ir.height - y, sb.h + dy));
            if (cropState.dragType.includes("w")) {
                const clampedDx = Math.max(ir.left - sb.x, Math.min(sb.w - minSize, dx));
                x = sb.x + clampedDx;
                w = sb.w - clampedDx;
            }
            if (cropState.dragType.includes("n")) {
                const clampedDy = Math.max(ir.top - sb.y, Math.min(sb.h - minSize, dy));
                y = sb.y + clampedDy;
                h = sb.h - clampedDy;
            }
            if (cropState.aspect !== "free") {
                const r = cropState.aspect;
                h = w / r;
                if (y + h > ir.top + ir.height) {
                    h = ir.top + ir.height - y;
                    w = h * r;
                }
            }
            cropState.box = { x, y, w, h };
        }
        renderCropSelectionBox();
    });

    const endDrag = () => { cropState.dragType = null; };
    boxEl.addEventListener("pointerup", endDrag);
    boxEl.addEventListener("pointercancel", endDrag);
}

function buildImageNodeHtml(croppedSrc, origSrc, sizePercent) {
    const isFull = sizePercent >= 95;
    const widthStyle = isFull ? "width: 100%;" : `width: calc(${sizePercent}% - 0.5rem);`;
    const blockCls = isFull ? "w-full-block" : "";
    return `<span contenteditable="false" data-size="${sizePercent}" style="${widthStyle}" class="note-img-item ${blockCls}"><img src="${croppedSrc}" data-orig-src="${origSrc}" alt="Lampiran gambar" class="w-full h-auto max-h-[340px] object-cover rounded-2xl border border-gray-200 dark:border-zinc-700 block"></span>`;
}

function applyCropAndInsertImage() {
    const imgEl = document.getElementById("cropper-source-img");
    const ir = cropState.imgRect;
    const b = cropState.box;

    const finishWithDataUrl = (finalSrc) => {
        const size = cropState.selectedSize;
        if (cropState.mode === "edit" && cropState.targetWrapper) {
            const isFull = size >= 95;
            cropState.targetWrapper.setAttribute("data-size", String(size));
            cropState.targetWrapper.style.width = isFull ? "100%" : `calc(${size}% - 0.5rem)`;
            if (isFull) cropState.targetWrapper.classList.add("w-full-block");
            else cropState.targetWrapper.classList.remove("w-full-block");

            const innerImg = cropState.targetWrapper.querySelector("img");
            if (innerImg) {
                innerImg.src = finalSrc;
                innerImg.setAttribute("data-orig-src", cropState.origSrc);
            }
        } else {
            const editor = document.getElementById("editor-visual-area");
            editor.focus();
            const nodeHtml = buildImageNodeHtml(finalSrc, cropState.origSrc, size) + "&#8203;";
            document.execCommand("insertHTML", false, nodeHtml);
        }
        closeModal("image-crop-modal");
    };

    try {
        const natW = imgEl.naturalWidth || 800;
        const natH = imgEl.naturalHeight || 600;
        const scaleX = natW / (ir.width || natW);
        const scaleY = natH / (ir.height || natH);

        const sx = Math.max(0, (b.x - ir.left) * scaleX);
        const sy = Math.max(0, (b.y - ir.top) * scaleY);
        const sw = Math.max(10, b.w * scaleX);
        const sh = Math.max(10, b.h * scaleY);

        const canvas = document.createElement("canvas");
        const maxOut = 960;
        let outW = sw;
        let outH = sh;
        if (outW > maxOut) {
            outH = Math.round((outH * maxOut) / outW);
            outW = maxOut;
        }
        canvas.width = Math.round(outW);
        canvas.height = Math.round(outH);
        const ctx = canvas.getContext("2d");
        ctx.drawImage(imgEl, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
        finishWithDataUrl(canvas.toDataURL("image/jpeg", 0.85));
    } catch (err) {
        finishWithDataUrl(cropState.origSrc);
    }
}

function deleteEditingImageFromEditor() {
    if (cropState.targetWrapper) cropState.targetWrapper.remove();
    closeModal("image-crop-modal");
}

function compressImageFile(file, maxWidth, quality, callback) {
    const reader = new FileReader();
    reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement("canvas");
            let w = img.width;
            let h = img.height;
            if (w > maxWidth) {
                h = Math.round((h * maxWidth) / w);
                w = maxWidth;
            }
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0, w, h);
            callback(canvas.toDataURL("image/jpeg", quality));
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

function serializeVisualEditorContent() {
    const editor = document.getElementById("editor-visual-area");
    const lines = [];

    const formatImgToken = (imgEl, wrapperEl) => {
        const src = imgEl.getAttribute("src");
        if (!src) return null;
        const size = wrapperEl ? (wrapperEl.getAttribute("data-size") || "100") : "100";
        return size !== "100" ? `(${src}|w=${size})` : `(${src})`;
    };

    const hasBlockDescendant = (el) => {
        return Boolean(el.querySelector("ul, ol, li, h1, h2, h3, h4, hr, div, p, img, .note-img-item"));
    };

    const extractInline = (node) => {
        let out = "";
        node.childNodes.forEach(child => {
            if (child.nodeType === Node.TEXT_NODE) {
                out += child.textContent.replace(/\u200B/g, "");
            } else if (child.nodeType === Node.ELEMENT_NODE) {
                const tag = child.tagName;
                if (child.classList && child.classList.contains("note-img-item")) {
                    const img = child.querySelector("img");
                    const token = img ? formatImgToken(img, child) : null;
                    if (token) lines.push(token);
                } else if (tag === "B" || tag === "STRONG") {
                    const inner = extractInline(child).trim();
                    if (inner) out += `**${inner}**`;
                } else if (tag === "BR") {
                    out += "\n";
                } else if (tag === "IMG") {
                    const token = formatImgToken(child, child.closest(".note-img-item"));
                    if (token) lines.push(token);
                } else if (tag === "UL" || tag === "OL" || tag === "LI") {
                    // Jangan gabungkan list secara polos di sini; biarkan walkBlock menanganinya
                } else {
                    out += extractInline(child);
                }
            }
        });
        return out;
    };

    const collectListItems = (listEl, isOrdered) => {
        const items = listEl.querySelectorAll(":scope > li");
        let idx = 1;
        items.forEach(li => {
            const rawText = extractInline(li).trim();
            if (!rawText) return;
            rawText.split(/\r?\n/).forEach(sub => {
                const cleanSub = sub.trim();
                if (!cleanSub) return;
                if (isOrdered) {
                    lines.push(`${idx}. ${cleanSub}`);
                    idx++;
                } else {
                    lines.push(`* ${cleanSub}`);
                }
            });
        });
    };

    const walkBlock = (node) => {
        if (node.nodeType === Node.TEXT_NODE) {
            const txt = node.textContent.replace(/\u200B/g, "").trim();
            if (txt) lines.push(txt);
            return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return;

        if (node.classList && node.classList.contains("note-img-item")) {
            const img = node.querySelector("img");
            const token = img ? formatImgToken(img, node) : null;
            if (token) lines.push(token);
            return;
        }

        const tag = node.tagName;
        if (tag === "H1" || tag === "H2") {
            const txt = node.textContent.trim();
            if (txt) lines.push(`### ${txt}`);
        } else if (tag === "H3" || tag === "H4") {
            const txt = node.textContent.trim();
            if (txt) lines.push(`## ${txt}`);
        } else if (tag === "HR") {
            lines.push("===");
        } else if (tag === "IMG") {
            const token = formatImgToken(node, node.closest(".note-img-item"));
            if (token) lines.push(token);
        } else if (tag === "UL") {
            collectListItems(node, false);
        } else if (tag === "OL") {
            collectListItems(node, true);
        } else if (tag === "LI") {
            const parentTag = node.parentElement ? node.parentElement.tagName : "";
            const txt = extractInline(node).trim();
            if (txt) {
                lines.push(parentTag === "OL" ? `1. ${txt}` : `* ${txt}`);
            }
        } else if (["P", "DIV", "SECTION", "ARTICLE", "SPAN"].includes(tag)) {
            if (hasBlockDescendant(node)) {
                node.childNodes.forEach(walkBlock);
            } else {
                const txt = extractInline(node).trim();
                if (txt) {
                    txt.split(/\r?\n/).forEach(sub => {
                        if (sub.trim()) lines.push(sub.trim());
                    });
                }
            }
        } else {
            node.childNodes.forEach(walkBlock);
        }
    };

    editor.childNodes.forEach(walkBlock);
    return lines.join("\n\n").trim();
}

function handleTagKeydown(e) {
    const input = e.target;
    if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        addTagChip(input.value);
        input.value = "";
    } else if (e.key === "Backspace" && input.value === "" && state.editorTags.length > 0) {
        state.editorTags.pop();
        renderEditorTagChips();
    }
}

function handleTagSpaceInput(input) {
    if (input.value.includes(" ")) {
        input.value.split(/\s+/).forEach(p => { if (p.trim()) addTagChip(p); });
        input.value = "";
    }
}

function addTagChip(raw) {
    const clean = raw.replace(/^#+/, "").trim();
    if (!clean) return;
    if (!state.editorTags.some(t => t.toLowerCase() === clean.toLowerCase())) {
        state.editorTags.push(clean);
        renderEditorTagChips();
    }
}

function removeTagChip(idx) {
    state.editorTags.splice(idx, 1);
    renderEditorTagChips();
}

function renderEditorTagChips() {
    const box = document.getElementById("editor-tag-chips");
    box.innerHTML = state.editorTags.map((t, i) => `
        <span class="inline-flex items-center gap-1 bg-blue-600 text-white text-[11px] font-medium px-2.5 py-0.5 rounded-full">
            <span>#${escapeHtml(t)}</span>
            <button type="button" onclick="removeTagChip(${i})" class="hover:opacity-75 cursor-pointer">×</button>
        </span>
    `).join("");
}

function attemptCloseEditor() {
    const titleVal = document.getElementById("editor-title-input").value.trim();
    const bodyVal = serializeVisualEditorContent();
    if (!titleVal && !bodyVal) {
        closeModal("editor-modal");
        return;
    }
    openModal("cancel-editor-modal");
}

function confirmSaveDraftAndClose() {
    closeModal("cancel-editor-modal");
    saveCurrentAsDraft();
}

function confirmDiscardAndClose() {
    closeModal("cancel-editor-modal");
    closeModal("editor-modal");
}

function saveCurrentAsDraft() {
    const me = getCurrentUser();
    if (!me) return;
    const pendingTag = document.getElementById("editor-tag-input").value.trim();
    if (pendingTag) addTagChip(pendingTag);

    const titleVal = document.getElementById("editor-title-input").value.trim();
    const bodyVal = serializeVisualEditorContent();
    if (!titleVal && !bodyVal) {
        showToast("Isi catatan masih kosong");
        return;
    }

    state.draftsByUser[me.id] = {
        id: "draft-" + me.id,
        authorId: me.id,
        displayDate: formatIndoDate(new Date().toISOString(), true),
        Topic: titleVal,
        Tags: [...state.editorTags],
        ColourCard: state.editorSelectedColor,
        Notes: bodyVal
    };
    saveDraftsLocal();
    closeModal("editor-modal");
    showToast("Tersimpan sebagai draft");
    if (!document.getElementById("page-profile").classList.contains("hidden")) {
        renderProfilePage(state.viewingProfileId || me.id);
    }
}

async function publishEditorNote() {
    const me = getCurrentUser();
    if (!me) return;
    const pendingTag = document.getElementById("editor-tag-input").value.trim();
    if (pendingTag) addTagChip(pendingTag);

    const titleVal = document.getElementById("editor-title-input").value.trim();
    const bodyVal = serializeVisualEditorContent();
    if (!titleVal && !bodyVal) {
        showToast("Tulis judul atau isi catatan terlebih dahulu");
        return;
    }

    const postBtn = document.querySelector("#editor-modal button[onclick='publishEditorNote()']");
    if (postBtn) {
        postBtn.disabled = true;
        postBtn.textContent = "Memposting...";
    }

    try {
        await api.createNote({
            authorId: me.id,
            topic: titleVal,
            notesBody: bodyVal || titleVal,
            tags: [...state.editorTags],
            colourCard: state.editorSelectedColor
        });

        if (state.draftsByUser[me.id]) {
            delete state.draftsByUser[me.id];
            saveDraftsLocal();
        }

        closeModal("editor-modal");
        switchMainView("feed");
        setFeedMode("explore");
        showToast("Catatan berhasil diposting!");
        await syncFromSupabase();
    } catch (err) {
        console.error(err);
        showToast("Gagal memposting catatan: " + (err.message || "Coba lagi"));
    } finally {
        if (postBtn) {
            postBtn.disabled = false;
            postBtn.textContent = "Posting";
        }
    }
}

// ==========================================
// CARD DISPLAY & FEED RENDERING
// ==========================================
function getNoteCardHeadingAndExcerpt(note) {
    const cleanLines = getCleanTextLines(note.Notes);
    const explicitTitle = (note.Topic || "").trim();

    if (explicitTitle) {
        const firstBody = cleanLines[0] || "";
        const excerpt = firstBody.length > 85 ? firstBody.slice(0, 85).trim() + " ...." : firstBody;
        return { heading: explicitTitle, excerpt };
    }
    if (cleanLines.length === 0) return { heading: "Catatan Tanpa Judul", excerpt: "" };
    if (cleanLines.length === 1) {
        const line1 = cleanLines[0];
        return { heading: line1.length > 68 ? line1.slice(0, 68).trim() + " ...." : line1, excerpt: "" };
    }
    const line1 = cleanLines[0];
    const line2 = cleanLines[1];
    return {
        heading: line1.length > 68 ? line1.slice(0, 68).trim() + " ...." : line1,
        excerpt: line2.length > 85 ? line2.slice(0, 85).trim() + " ...." : line2
    };
}

function getCleanTextLines(notesRaw) {
    if (!notesRaw) return [];
    const result = [];
    notesRaw.split(/\r?\n/).forEach(raw => {
        const t = raw.trim();
        if (!t || t === "===" || /^\((https?:\/\/|data:image\/)[^\s)|]+(?:\|w=\d+)?\)$/.test(t)) return;
        const cleaned = t
            .replace(/^#{1,3}\s+/, "")
            .replace(/^(\*|-|\d+\.)\s+/, "")
            .replace(/\*\*(.*?)\*\*/g, "$1")
            .trim();
        if (cleaned) result.push(cleaned);
    });
    return result;
}

function countTotalComments(note) {
    if (!note.comments) return 0;
    let total = note.comments.length;
    note.comments.forEach(c => { if (c.replies) total += c.replies.length; });
    return total;
}

function setFeedMode(mode) {
    state.feedMode = mode;
    const btnEx = document.getElementById("tab-btn-explore");
    const btnFo = document.getElementById("tab-btn-following");
    const sub = document.getElementById("feed-subtitle");

    if (mode === "explore") {
        btnEx.className = "px-4 py-1.5 rounded-full text-xs sm:text-sm font-semibold bg-black text-white dark:bg-white dark:text-black transition cursor-pointer";
        btnFo.className = "px-4 py-1.5 rounded-full text-xs sm:text-sm font-medium bg-gray-100 dark:bg-zinc-900 text-gray-700 dark:text-zinc-300 hover:bg-gray-200 dark:hover:bg-zinc-800 transition cursor-pointer";
        sub.textContent = "Semua catatan terbaru";
    } else {
        btnFo.className = "px-4 py-1.5 rounded-full text-xs sm:text-sm font-semibold bg-black text-white dark:bg-white dark:text-black transition cursor-pointer";
        btnEx.className = "px-4 py-1.5 rounded-full text-xs sm:text-sm font-medium bg-gray-100 dark:bg-zinc-900 text-gray-700 dark:text-zinc-300 hover:bg-gray-200 dark:hover:bg-zinc-800 transition cursor-pointer";
        sub.textContent = "Dari akun yang kamu ikuti";
    }
    renderFeed();
}

function handleSearchInput(val) {
    state.searchQuery = val;
    document.getElementById("main-search-input").value = val;
    document.getElementById("sidebar-search-input").value = val;
    const clearBtn = document.getElementById("btn-clear-search");
    if (val.trim()) clearBtn.classList.remove("hidden");
    else clearBtn.classList.add("hidden");

    if (document.getElementById("page-feed").classList.contains("hidden")) {
        switchMainView("feed");
    }
    renderFeed();
}

function toggleTagFilter(tag) {
    state.selectedTag = (state.selectedTag && state.selectedTag.toLowerCase() === tag.toLowerCase()) ? null : tag;
    if (document.getElementById("page-feed").classList.contains("hidden")) {
        switchMainView("feed");
    }
    renderAll();
}

function clearFilters() {
    state.searchQuery = "";
    state.selectedTag = null;
    document.getElementById("main-search-input").value = "";
    document.getElementById("sidebar-search-input").value = "";
    document.getElementById("btn-clear-search").classList.add("hidden");
    renderAll();
}

function renderTags() {
    const tagSet = new Set();
    state.notes.forEach(n => (n.Tags || []).forEach(t => tagSet.add(t)));
    const tags = Array.from(tagSet);

    const makePills = () => tags.map(t => {
        const active = state.selectedTag && state.selectedTag.toLowerCase() === t.toLowerCase();
        const cls = active
            ? "bg-blue-600 text-white"
            : "bg-[#EFEFEF] dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 hover:bg-gray-300 dark:hover:bg-zinc-700";
        return `
            <button onclick="toggleTagFilter('${escapeHtml(t)}'); closeMobileSidebar();"
                    class="${cls} text-[11px] font-medium px-3 py-1 rounded-full whitespace-nowrap transition cursor-pointer">
                #${escapeHtml(t)}
            </button>
        `;
    }).join("");

    document.getElementById("main-tags-container").innerHTML = makePills();
    document.getElementById("sidebar-tags-container").innerHTML = makePills() || `<span class="text-[11px] text-gray-400">Belum ada tag</span>`;
}

function renderFeed() {
    const me = getCurrentUser();
    const isSearching = Boolean(state.searchQuery.trim() || state.selectedTag);
    const tabsBar = document.getElementById("feed-tabs-bar");
    const searchHeader = document.getElementById("search-result-header");
    const container = document.getElementById("feed-cards-container");
    const emptyState = document.getElementById("feed-empty-state");
    const emptyMsg = document.getElementById("feed-empty-message");

    let list = [...state.notes];

    if (isSearching) {
        tabsBar.classList.add("hidden");
        searchHeader.classList.remove("hidden");
        container.className = "grid grid-cols-2 md:grid-cols-3 gap-3.5 sm:gap-5";

        const q = state.searchQuery.trim().toLowerCase();
        list = list.filter(n => {
            const author = getUserById(n.authorId);
            const matchTag = !state.selectedTag || (n.Tags || []).some(t => t.toLowerCase() === state.selectedTag.toLowerCase());
            const matchQ = !q ||
                (n.Topic || "").toLowerCase().includes(q) ||
                (n.Notes || "").toLowerCase().includes(q) ||
                (n.Tags || []).some(t => t.toLowerCase().includes(q)) ||
                author.name.toLowerCase().includes(q) ||
                author.username.toLowerCase().includes(q);
            return matchTag && matchQ;
        });
    } else {
        tabsBar.classList.remove("hidden");
        searchHeader.classList.add("hidden");
        container.className = "max-w-xl mx-auto grid grid-cols-1 gap-4 sm:gap-5";

        if (state.feedMode === "following") {
            if (!me) {
                container.innerHTML = "";
                emptyMsg.textContent = "Masuk ke akunmu untuk melihat catatan dari pengguna yang kamu ikuti.";
                emptyState.classList.remove("hidden");
                return;
            }
            list = list.filter(n => me.following.includes(n.authorId) || n.authorId === me.id);
        }
    }

    if (list.length === 0) {
        container.innerHTML = "";
        emptyMsg.textContent = isSearching
            ? "Tidak ada catatan yang cocok dengan pencarian atau tag yang dipilih."
            : "Belum ada catatan publik. Jadilah yang pertama menulis catatan!";
        emptyState.classList.remove("hidden");
        return;
    }

    emptyState.classList.add("hidden");
    container.innerHTML = list.map((note, i) => createNoteCardHtml(note, `feed-note-${i}`, { compact: isSearching })).join("");

    list.forEach((note, i) => {
        const imgUrl = extractFirstImageUrl(note.Notes);
        if (imgUrl) applyImageBrightnessToCard(`feed-note-${i}`, imgUrl);
    });
}

function createNoteCardHtml(note, domId, opts = {}) {
    const author = getUserById(note.authorId);
    const me = getCurrentUser();
    const isMe = me && me.id === author.id;
    const isFollowing = me ? me.following.includes(author.id) : false;
    const isLiked = me ? (note.likes || []).includes(me.id) : false;
    const isSaved = me ? state.boards.some(b => b.ownerId === me.id && b.noteIds.includes(note.id)) : false;
    const commentTotal = countTotalComments(note);

    const { heading, excerpt } = getNoteCardHeadingAndExcerpt(note);
    const imgUrl = extractFirstImageUrl(note.Notes);
    const customHex = normalizeHexColor(note.ColourCard);

    const validTags = (note.Tags || []).filter(t => t && t.trim() !== "");
    const tagsHtml = validTags.length > 0
        ? `<div class="flex flex-wrap gap-1 mb-2">
            ${validTags.slice(0, 3).map(t => `
                <span class="bg-[#2563EB] text-white text-[10px] font-medium px-2.5 py-0.5 rounded-full">
                    ${escapeHtml(t)}
                </span>
            `).join("")}
           </div>`
        : "";

    const heartSvg = isLiked
        ? `<svg class="w-4 h-4 text-red-500 fill-red-500" viewBox="0 0 24 24"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>`
        : `<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"/></svg>`;

    const commentSvg = `<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8v.5z"/></svg>`;
    const shareSvg = `<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4 12v8a2 2 0 002 2h12a2 2 0 002-2v-8M16 6l-4-4-4 4M12 2v13"/></svg>`;
    const bookmarkSvg = isSaved
        ? `<svg class="w-4 h-4 fill-current" viewBox="0 0 24 24"><path d="M5 3h14a1 1 0 011 1v17l-8-4-8 4V4a1 1 0 011-1z"/></svg>`
        : `<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z"/></svg>`;

    const avatarMini = author.photoUrl
        ? `<img src="${escapeHtml(author.photoUrl)}" class="w-full h-full object-cover">`
        : `<span>${escapeHtml(author.name.charAt(0).toUpperCase())}</span>`;

    if (imgUrl) {
        const followBtn = !isMe ? `
            <button onclick="toggleFollowUser('${author.id}', event)"
                    class="card-follow-btn text-[10px] font-semibold px-2.5 py-0.5 rounded-full transition cursor-pointer ${isFollowing ? 'border border-white/60 text-white' : 'bg-[#2563EB] text-white'}">
                ${isFollowing ? 'Following' : '+ Follow'}
            </button>
        ` : "";

        return `
            <article id="${domId}" onclick="openNoteReader('${note.id}', false)"
                     class="note-card relative overflow-hidden rounded-[22px] p-4 sm:p-5 cursor-pointer flex flex-col justify-between min-h-[185px] shadow-sm bg-gray-900">
                <img src="${escapeHtml(imgUrl)}" alt="" class="absolute inset-0 w-full h-full object-cover scale-110">
                <div class="card-blur-overlay absolute inset-0 backdrop-blur-md transition-colors duration-300"
                     style="background: linear-gradient(180deg, rgba(15,23,42,0.44) 0%, rgba(15,23,42,0.78) 100%);"></div>

                <div class="relative z-10 flex items-center justify-between gap-2 mb-3">
                    <button onclick="openUserProfile('${author.id}', event)" class="card-author flex items-center gap-2 text-white min-w-0 cursor-pointer">
                        <span class="w-6 h-6 rounded-full bg-white/20 text-[10px] font-bold flex items-center justify-center overflow-hidden flex-shrink-0">
                            ${avatarMini}
                        </span>
                        <span class="text-xs font-medium truncate">@${escapeHtml(author.username)}</span>
                    </button>
                    ${followBtn}
                </div>

                <div class="relative z-10 my-auto">
                    ${tagsHtml}
                    <h3 class="card-title ${opts.compact ? 'text-sm sm:text-base' : 'text-base sm:text-xl'} font-bold text-white tracking-tight leading-snug line-clamp-2">
                        ${escapeHtml(heading)}
                    </h3>
                    ${excerpt ? `<p class="card-excerpt text-xs sm:text-sm text-white/90 leading-relaxed line-clamp-2 mt-1.5">${escapeHtml(excerpt)}</p>` : ""}
                </div>

                <div class="relative z-10 pt-3.5 mt-2 flex items-center justify-between gap-2">
                    <span class="card-date text-[10px] sm:text-[11px] text-white/75">${escapeHtml(note.displayDate)}</span>
                    <div class="card-actions flex items-center justify-end gap-3 text-white">
                        <button onclick="toggleLikeNote('${note.id}', event)" class="inline-flex items-center gap-1 hover:opacity-75 cursor-pointer">
                            ${heartSvg}
                            <span class="text-[11px] font-medium">${(note.likes || []).length}</span>
                        </button>
                        <button onclick="openNoteReader('${note.id}', true, event)" class="inline-flex items-center gap-1 hover:opacity-75 cursor-pointer">
                            ${commentSvg}
                            <span class="text-[11px] font-medium">${commentTotal}</span>
                        </button>
                        <button onclick="openShareModal('${note.id}', event)" class="inline-flex items-center hover:opacity-75 cursor-pointer">
                            ${shareSvg}
                        </button>
                        <button onclick="openBoardSaveModal('${note.id}', event)" class="inline-flex items-center hover:opacity-75 cursor-pointer">
                            ${bookmarkSvg}
                        </button>
                    </div>
                </div>
            </article>
        `;
    }

    const inlineBg = customHex ? `background-color: ${customHex};` : "";
    const defaultBg = customHex ? "" : "bg-[#F3F4F6] dark:bg-zinc-900";
    const isDarkBg = customHex ? isHexColorDark(customHex) : state.isDarkMode;

    const titleCls = customHex ? (isDarkBg ? "text-white" : "text-black") : "text-black dark:text-white";
    const excerptCls = customHex ? (isDarkBg ? "text-white/85" : "text-black/75") : "text-gray-600 dark:text-zinc-300";
    const mutedCls = customHex ? (isDarkBg ? "text-white/70" : "text-black/60") : "text-gray-500 dark:text-zinc-400";
    const followingCls = customHex
        ? (isDarkBg ? "border border-white/55 text-white" : "border border-black/45 text-black")
        : "border border-gray-300 dark:border-zinc-700 text-gray-800 dark:text-zinc-200";

    const followBtn = !isMe ? `
        <button onclick="toggleFollowUser('${author.id}', event)"
                class="text-[10px] font-semibold px-2.5 py-0.5 rounded-full transition cursor-pointer ${isFollowing ? followingCls : 'bg-[#2563EB] text-white'}">
            ${isFollowing ? 'Following' : '+ Follow'}
        </button>
    ` : "";

    return `
        <article id="${domId}" onclick="openNoteReader('${note.id}', false)"
                 style="${inlineBg}"
                 class="note-card ${defaultBg} rounded-[22px] p-4 sm:p-5 cursor-pointer flex flex-col justify-between min-h-[175px] shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
            <div class="flex items-center justify-between gap-2 mb-3">
                <button onclick="openUserProfile('${author.id}', event)" class="flex items-center gap-2 ${titleCls} min-w-0 cursor-pointer">
                    <span class="w-6 h-6 rounded-full bg-black/10 dark:bg-white/15 text-[10px] font-bold flex items-center justify-center overflow-hidden flex-shrink-0">
                        ${avatarMini}
                    </span>
                    <span class="text-xs font-medium truncate">@${escapeHtml(author.username)}</span>
                </button>
                ${followBtn}
            </div>

            <div class="my-auto">
                ${tagsHtml}
                <h3 class="${opts.compact ? 'text-sm sm:text-base' : 'text-base sm:text-xl'} font-bold ${titleCls} tracking-tight leading-snug line-clamp-2">
                    ${escapeHtml(heading)}
                </h3>
                ${excerpt ? `<p class="text-xs sm:text-sm ${excerptCls} leading-relaxed line-clamp-2 mt-1.5">${escapeHtml(excerpt)}</p>` : ""}
            </div>

            <div class="pt-3.5 mt-2 flex items-center justify-between gap-2">
                <span class="text-[10px] sm:text-[11px] ${mutedCls}">${escapeHtml(note.displayDate)}</span>
                <div class="flex items-center justify-end gap-3 ${titleCls}">
                    <button onclick="toggleLikeNote('${note.id}', event)" class="inline-flex items-center gap-1 hover:opacity-75 cursor-pointer">
                        ${heartSvg}
                        <span class="text-[11px] font-medium">${(note.likes || []).length}</span>
                    </button>
                    <button onclick="openNoteReader('${note.id}', true, event)" class="inline-flex items-center gap-1 hover:opacity-75 cursor-pointer">
                        ${commentSvg}
                        <span class="text-[11px] font-medium">${commentTotal}</span>
                    </button>
                    <button onclick="openShareModal('${note.id}', event)" class="inline-flex items-center hover:opacity-75 cursor-pointer">
                        ${shareSvg}
                    </button>
                    <button onclick="openBoardSaveModal('${note.id}', event)" class="inline-flex items-center hover:opacity-75 cursor-pointer">
                        ${bookmarkSvg}
                    </button>
                </div>
            </div>
        </article>
    `;
}

// ==========================================
// INTERACTIONS: FOLLOW, LIKE, READER, COMMENTS
// ==========================================
async function toggleFollowUser(targetUserId, event) {
    if (event) event.stopPropagation();
    const me = getCurrentUser();
    if (!me) {
        openAuthModal("login");
        return;
    }
    if (me.id === targetUserId) return;

    const target = getUserById(targetUserId);
    const isFollowing = me.following.includes(targetUserId);

    if (isFollowing) {
        openConfirmDialog(
            `Berhenti mengikuti @${target.username}?`,
            "Catatan terbaru dari akun ini tidak akan muncul di tab Following milikmu.",
            async () => {
                await api.setFollowRelation(me.id, targetUserId, false);
                await syncFromSupabase();
            }
        );
    } else {
        await api.setFollowRelation(me.id, targetUserId, true);
        await syncFromSupabase();
    }
}

async function toggleLikeNote(noteId, event) {
    if (event) event.stopPropagation();
    const me = getCurrentUser();
    if (!me) {
        openAuthModal("login");
        return;
    }
    const note = state.notes.find(n => n.id === noteId);
    if (!note) return;

    const currentlyLiked = (note.likes || []).includes(me.id);
    // Optimistic UI update
    if (currentlyLiked) note.likes = note.likes.filter(id => id !== me.id);
    else note.likes.push(me.id);
    renderAll();
    if (state.activeNoteId === noteId) openNoteReader(noteId, false);

    try {
        await api.toggleNoteLike(me.id, noteId, currentlyLiked);
    } catch (err) {
        await syncFromSupabase();
    }
}

function openNoteReader(noteId, scrollToComment = false, event = null) {
    if (event) event.stopPropagation();
    const note = state.notes.find(n => n.id === noteId);
    if (!note) return;

    state.activeNoteId = noteId;
    state.replyingToCommentId = null;
    document.getElementById("replying-to-banner").classList.add("hidden");

    switchMainView("reader");

    const author = getUserById(note.authorId);
    const me = getCurrentUser();
    const isMe = me && me.id === author.id;
    const isFollowing = me ? me.following.includes(author.id) : false;
    const isLiked = me ? (note.likes || []).includes(me.id) : false;
    const isSaved = me ? state.boards.some(b => b.ownerId === me.id && b.noteIds.includes(note.id)) : false;

    document.getElementById("reader-author-box").innerHTML = `
        <button onclick="openUserProfile('${author.id}')" class="text-right cursor-pointer">
            <div class="text-xs font-bold text-black dark:text-white">${escapeHtml(author.name)}</div>
            <div class="text-[11px] text-black/60 dark:text-white/60">@${escapeHtml(author.username)}</div>
        </button>
        ${!isMe ? `
            <button onclick="toggleFollowUser('${author.id}')"
                    class="text-xs font-semibold px-3 py-1 rounded-full border border-black dark:border-white ${isFollowing ? 'bg-black text-white dark:bg-white dark:text-black' : 'text-black dark:text-white'} cursor-pointer">
                ${isFollowing ? 'Following' : 'Follow'}
            </button>
        ` : `
            <button onclick="confirmDeleteNote('${note.id}')"
                    class="text-xs font-medium px-3 py-1 rounded-full border border-black/30 dark:border-white/30 text-black/75 dark:text-white/75 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black cursor-pointer">
                Hapus
            </button>
        `}
    `;

    const validTags = (note.Tags || []).filter(t => t && t.trim() !== "");
    document.getElementById("reader-tags").innerHTML = validTags.map(t => `
        <span class="border border-black dark:border-white text-black dark:text-white text-xs font-medium px-3 py-0.5 rounded-full">
            #${escapeHtml(t)}
        </span>
    `).join("");

    const { heading } = getNoteCardHeadingAndExcerpt(note);
    document.getElementById("reader-topic").textContent = heading;
    document.getElementById("reader-date").textContent = note.displayDate;
    document.getElementById("reader-body").innerHTML = renderFormattedNotes(note.Notes, true);

    document.getElementById("reader-like-svg").innerHTML = isLiked
        ? `<svg class="w-5 h-5 fill-current" viewBox="0 0 24 24"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>`
        : `<svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"/></svg>`;
    document.getElementById("reader-like-count").textContent = (note.likes || []).length;
    document.getElementById("reader-like-btn").onclick = () => toggleLikeNote(note.id);

    document.getElementById("reader-save-svg").innerHTML = isSaved
        ? `<svg class="w-5 h-5 fill-current" viewBox="0 0 24 24"><path d="M5 3h14a1 1 0 011 1v17l-8-4-8 4V4a1 1 0 011-1z"/></svg>`
        : `<svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z"/></svg>`;
    document.getElementById("reader-save-btn").onclick = () => openBoardSaveModal(note.id);
    document.getElementById("reader-share-btn").onclick = () => openShareModal(note.id);

    renderCommentsSection(note);

    if (scrollToComment) setTimeout(() => scrollToComments(), 100);
    else window.scrollTo({ top: 0, behavior: "smooth" });
}

function confirmDeleteNote(noteId) {
    openConfirmDialog(
        "Hapus catatan ini?",
        "Catatan yang dihapus tidak dapat dikembalikan.",
        async () => {
            await api.deleteNoteById(noteId);
            backFromReader();
            showToast("Catatan dihapus");
            await syncFromSupabase();
        }
    );
}

function scrollToComments() {
    const sec = document.getElementById("reader-comments-section");
    if (sec) {
        sec.scrollIntoView({ behavior: "smooth" });
        setTimeout(() => {
            const inp = document.getElementById("comment-input");
            if (inp) inp.focus();
        }, 300);
    }
}

function backFromReader() {
    state.activeNoteId = null;
    if (window.location.hash.startsWith("#note=")) {
        history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    switchMainView("feed");
    setTimeout(() => updateNavBubble(state.activeNavTab), 60);
}

function renderCommentsSection(note) {
    const total = countTotalComments(note);
    document.getElementById("reader-comment-count").textContent = total;
    document.getElementById("comments-heading-count").textContent = total;

    const listEl = document.getElementById("reader-comments-list");
    const comments = note.comments || [];

    if (comments.length === 0) {
        listEl.innerHTML = `<p class="text-xs text-black/55 dark:text-white/55">Belum ada komentar. Jadilah yang pertama berkomentar!</p>`;
        return;
    }

    listEl.innerHTML = comments.map(c => {
        const cUser = getUserById(c.userId);
        const repliesHtml = (c.replies || []).map(r => {
            const rUser = getUserById(r.userId);
            return `
                <div class="ml-5 mt-2.5 pl-3 border-l border-black/25 dark:border-white/25">
                    <div class="flex items-center gap-2 text-xs">
                        <strong class="text-black dark:text-white">@${escapeHtml(rUser.username)}</strong>
                        <span class="text-[10px] text-black/50 dark:text-white/50">${escapeHtml(r.date)}</span>
                    </div>
                    <p class="text-xs sm:text-sm text-black dark:text-white mt-0.5">${escapeHtml(r.text)}</p>
                </div>
            `;
        }).join("");

        return `
            <div class="p-3.5 rounded-2xl border border-black/15 dark:border-white/15">
                <div class="flex items-center justify-between text-xs mb-1">
                    <button onclick="openUserProfile('${cUser.id}')" class="font-bold text-black dark:text-white hover:underline cursor-pointer">
                        @${escapeHtml(cUser.username)}
                    </button>
                    <span class="text-[10px] text-black/50 dark:text-white/50">${escapeHtml(c.date)}</span>
                </div>
                <p class="text-xs sm:text-sm text-black dark:text-white leading-relaxed">${escapeHtml(c.text)}</p>
                <button type="button" onclick="startReplyToComment('${c.id}', '${escapeHtml(cUser.username)}')"
                        class="mt-1.5 text-[11px] font-semibold text-black/70 dark:text-white/70 hover:underline cursor-pointer">
                    Balas
                </button>
                ${repliesHtml}
            </div>
        `;
    }).join("");
}

function startReplyToComment(commentId, username) {
    const me = getCurrentUser();
    if (!me) {
        openAuthModal("login");
        return;
    }
    state.replyingToCommentId = commentId;
    document.getElementById("replying-to-name").textContent = `@${username}`;
    document.getElementById("replying-to-banner").classList.remove("hidden");
    const inp = document.getElementById("comment-input");
    inp.placeholder = `Balas @${username}...`;
    inp.focus();
}

function cancelReply() {
    state.replyingToCommentId = null;
    document.getElementById("replying-to-banner").classList.add("hidden");
    document.getElementById("comment-input").placeholder = "Tulis komentar...";
}

async function submitComment(e) {
    e.preventDefault();
    const me = getCurrentUser();
    if (!me) {
        openAuthModal("login");
        return;
    }
    if (!state.activeNoteId) return;

    const inp = document.getElementById("comment-input");
    const text = inp.value.trim();
    if (!text) return;

    const parentId = state.replyingToCommentId;
    inp.value = "";
    cancelReply();

    try {
        await api.addComment({
            noteId: state.activeNoteId,
            userId: me.id,
            content: text,
            parentId
        });
        await syncFromSupabase();
    } catch (err) {
        showToast("Gagal mengirim komentar");
    }
}

// ==========================================
// PAPAN (BOARDS)
// ==========================================
function openBoardSaveModal(noteId, event) {
    if (event) event.stopPropagation();
    const me = getCurrentUser();
    if (!me) {
        openAuthModal("login");
        return;
    }
    state.savingNoteId = noteId;
    state.newBoardIsPublic = true;
    state.newBoardColor = "#DBEAFE";

    renderBoardPickerList();
    setNewBoardVisibility(true);
    renderNewBoardPalette();
    openModal("board-save-modal");
}

function renderBoardPickerList() {
    const me = getCurrentUser();
    const box = document.getElementById("board-picker-list");
    const myBoards = state.boards.filter(b => b.ownerId === me.id);

    if (myBoards.length === 0) {
        box.innerHTML = `<p class="text-xs text-gray-500 py-2">Belum ada papan. Buat papan pertamamu di bawah ini!</p>`;
        return;
    }

    box.innerHTML = myBoards.map(b => {
        const hasNote = b.noteIds.includes(state.savingNoteId);
        return `
            <button type="button" onclick="toggleNoteInBoard('${b.id}')"
                    class="w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl border ${hasNote ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/30' : 'border-gray-200 dark:border-zinc-800'} text-left transition cursor-pointer">
                <div class="flex items-center gap-2.5 min-w-0">
                    <span class="w-4 h-4 rounded-full flex-shrink-0 border border-black/15" style="background-color: ${b.color || '#E5E7EB'};"></span>
                    <span class="text-xs font-semibold text-black dark:text-white truncate">${escapeHtml(b.name)}</span>
                    <span class="text-[10px] text-gray-400">(${b.isPublic ? 'Publik' : 'Privat'})</span>
                </div>
                <span class="text-xs font-bold ${hasNote ? 'text-blue-600' : 'text-gray-400'}">
                    ${hasNote ? 'Tersimpan ✓' : '+ Simpan'}
                </span>
            </button>
        `;
    }).join("");
}

async function toggleNoteInBoard(boardId) {
    const board = state.boards.find(b => b.id === boardId);
    if (!board || !state.savingNoteId) return;

    const exists = board.noteIds.includes(state.savingNoteId);
    await api.toggleNoteOnBoard(boardId, state.savingNoteId, exists);
    showToast(exists ? `Dihapus dari "${board.name}"` : `Disimpan ke "${board.name}"`);
    await syncFromSupabase();
    renderBoardPickerList();
}

function setNewBoardVisibility(isPub) {
    state.newBoardIsPublic = isPub;
    const pubBtn = document.getElementById("new-board-vis-public");
    const priBtn = document.getElementById("new-board-vis-private");
    if (isPub) {
        pubBtn.className = "flex-1 py-1.5 rounded-lg bg-white dark:bg-zinc-950 font-semibold text-black dark:text-white shadow-xs cursor-pointer";
        priBtn.className = "flex-1 py-1.5 rounded-lg text-gray-600 dark:text-zinc-400 cursor-pointer";
    } else {
        priBtn.className = "flex-1 py-1.5 rounded-lg bg-white dark:bg-zinc-950 font-semibold text-black dark:text-white shadow-xs cursor-pointer";
        pubBtn.className = "flex-1 py-1.5 rounded-lg text-gray-600 dark:text-zinc-400 cursor-pointer";
    }
}

function renderNewBoardPalette() {
    const box = document.getElementById("new-board-palette");
    box.innerHTML = CARD_COLOR_PALETTE.filter(c => c.hex).map(c => {
        const active = state.newBoardColor === c.hex;
        return `
            <button type="button" onclick="setNewBoardColor('${c.hex}')"
                    style="background-color: ${c.hex};"
                    class="w-4 h-4 rounded-full border border-black/15 ${active ? 'ring-2 ring-blue-600 ring-offset-1 scale-110' : ''} cursor-pointer"></button>
        `;
    }).join("");
}

function setNewBoardColor(hex) {
    state.newBoardColor = hex;
    renderNewBoardPalette();
}

async function createBoardAndSaveNote() {
    const me = getCurrentUser();
    if (!me) return;
    const name = document.getElementById("new-board-name-input").value.trim() || "untuk dilihat nanti";

    await api.createBoard({
        ownerId: me.id,
        name,
        color: state.newBoardColor || "#DBEAFE",
        isPublic: state.newBoardIsPublic,
        initialNoteId: state.savingNoteId
    });

    closeModal("board-save-modal");
    showToast(`Disimpan ke papan "${name}"`);
    await syncFromSupabase();
}

function toggleBoardStack(boardId) {
    state.openedBoardId = (state.openedBoardId === boardId) ? null : boardId;
    if (state.viewingProfileId) renderProfilePage(state.viewingProfileId);
}

async function toggleLikeBoard(boardId, event) {
    if (event) event.stopPropagation();
    const me = getCurrentUser();
    if (!me) {
        openAuthModal("login");
        return;
    }
    const board = state.boards.find(b => b.id === boardId);
    if (!board || !board.isPublic) return;

    const liked = (board.likes || []).includes(me.id);
    await api.toggleBoardLike(me.id, boardId, liked);
    await syncFromSupabase();
}

function openEditBoardModal(boardId, event) {
    if (event) event.stopPropagation();
    const board = state.boards.find(b => b.id === boardId);
    if (!board) return;

    state.editingBoardId = boardId;
    state.editBoardIsPublic = Boolean(board.isPublic);
    state.editBoardColor = board.color || "#DBEAFE";

    document.getElementById("edit-board-name-input").value = board.name;
    setEditBoardVisibility(state.editBoardIsPublic);
    renderEditBoardPalette();
    openModal("board-edit-modal");
}

function setEditBoardVisibility(isPub) {
    state.editBoardIsPublic = isPub;
    const pubBtn = document.getElementById("edit-board-vis-public");
    const priBtn = document.getElementById("edit-board-vis-private");
    if (isPub) {
        pubBtn.className = "flex-1 py-1.5 rounded-lg bg-white dark:bg-zinc-950 font-semibold text-black dark:text-white shadow-xs cursor-pointer";
        priBtn.className = "flex-1 py-1.5 rounded-lg text-gray-600 dark:text-zinc-400 cursor-pointer";
    } else {
        priBtn.className = "flex-1 py-1.5 rounded-lg bg-white dark:bg-zinc-950 font-semibold text-black dark:text-white shadow-xs cursor-pointer";
        pubBtn.className = "flex-1 py-1.5 rounded-lg text-gray-600 dark:text-zinc-400 cursor-pointer";
    }
}

function renderEditBoardPalette() {
    const box = document.getElementById("edit-board-palette");
    box.innerHTML = CARD_COLOR_PALETTE.filter(c => c.hex).map(c => {
        const active = state.editBoardColor === c.hex;
        return `
            <button type="button" onclick="setEditBoardColor('${c.hex}')"
                    style="background-color: ${c.hex};"
                    class="w-5 h-5 rounded-full border border-black/15 ${active ? 'ring-2 ring-blue-600 ring-offset-2 scale-110' : ''} cursor-pointer"></button>
        `;
    }).join("");
}

function setEditBoardColor(hex) {
    state.editBoardColor = hex;
    renderEditBoardPalette();
}

async function saveBoardEdits() {
    const newName = document.getElementById("edit-board-name-input").value.trim();
    if (!state.editingBoardId) return;

    await api.updateBoard(state.editingBoardId, {
        name: newName || "Papan",
        color: state.editBoardColor,
        is_public: state.editBoardIsPublic
    });
    closeModal("board-edit-modal");
    showToast("Papan diperbarui");
    await syncFromSupabase();
}

async function deleteEditingBoard() {
    if (!state.editingBoardId) return;
    await api.deleteBoard(state.editingBoardId);
    if (state.openedBoardId === state.editingBoardId) state.openedBoardId = null;
    closeModal("board-edit-modal");
    showToast("Papan dihapus");
    await syncFromSupabase();
}

// ==========================================
// SHARE MODAL & WATERMARK COPY
// ==========================================
function openShareModal(noteId, event) {
    if (event) event.stopPropagation();
    state.sharingNoteId = noteId;
    openModal("share-modal");
}

function getNoteShareUrl(noteId) {
    const base = window.location.href.split("#")[0];
    return `${base}#note=${encodeURIComponent(noteId)}`;
}

function copyToClipboardFallback(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (err) {}
    document.body.removeChild(ta);
}

function copyNoteLink() {
    if (!state.sharingNoteId) return;
    copyToClipboardFallback(getNoteShareUrl(state.sharingNoteId));
    closeModal("share-modal");
    showToast("Link notes disalin");
}

function nativeShareNoteLink() {
    if (!state.sharingNoteId) return;
    const note = state.notes.find(n => n.id === state.sharingNoteId);
    const url = getNoteShareUrl(state.sharingNoteId);
    const { heading } = note ? getNoteCardHeadingAndExcerpt(note) : { heading: "Noteins" };

    if (navigator.share) {
        navigator.share({ title: heading, url }).catch(() => {});
        closeModal("share-modal");
    } else {
        copyNoteLink();
    }
}

function copyNoteTextWithWatermark() {
    if (!state.sharingNoteId) return;
    const note = state.notes.find(n => n.id === state.sharingNoteId);
    if (!note) return;

    const author = getUserById(note.authorId);
    const url = getNoteShareUrl(note.id);
    const cleanLines = getCleanTextLines(note.Notes);
    const titleLine = (note.Topic || "").trim();
    const fullBody = titleLine ? `${titleLine}\n\n${cleanLines.join("\n")}` : cleanLines.join("\n");

    copyToClipboardFallback(`${fullBody}\n\nnotes by:${author.name}\n${url}`);
    closeModal("share-modal");
    showToast("Catatan & watermark disalin");
}

// ==========================================
// PROFILE PAGE & EDIT PROFILE
// ==========================================
function openMyProfile() {
    const me = getCurrentUser();
    if (!me) {
        openAuthModal("login");
        return;
    }
    openUserProfile(me.id);
}

function openUserProfile(userId, event) {
    if (event) event.stopPropagation();
    state.viewingProfileId = userId;
    state.profileTab = "notes";
    state.openedBoardId = null;
    updateNavBubble("profile");
    switchMainView("profile");
    renderProfilePage(userId);
    window.scrollTo({ top: 0, behavior: "smooth" });
}

function setProfileTab(tab) {
    state.profileTab = tab;
    state.openedBoardId = null;
    if (state.viewingProfileId) renderProfilePage(state.viewingProfileId);
}

function renderProfilePage(userId) {
    const user = getUserById(userId);
    const me = getCurrentUser();
    const isMe = me && me.id === user.id;
    const isFollowing = me ? me.following.includes(user.id) : false;

    const userNotes = state.notes.filter(n => n.authorId === user.id);

    const avatarCircle = document.getElementById("profile-avatar-circle");
    if (user.photoUrl) {
        avatarCircle.innerHTML = `<img src="${escapeHtml(user.photoUrl)}" class="w-full h-full object-cover">`;
    } else {
        avatarCircle.textContent = user.name.charAt(0).toUpperCase();
    }

    document.getElementById("prof-display-name").textContent = user.name;
    document.getElementById("prof-username").textContent = `@${user.username}`;
    document.getElementById("prof-bio").textContent = user.bio || "Belum ada bio.";
    document.getElementById("prof-stat-notes").textContent = userNotes.length;
    document.getElementById("prof-stat-followers").textContent = (user.followers || []).length;
    document.getElementById("prof-stat-following").textContent = (user.following || []).length;

    const actionBox = document.getElementById("prof-action-buttons");
    if (isMe) {
        actionBox.innerHTML = `
            <button onclick="openEditProfileModal()"
                    class="px-4 py-2 rounded-full text-xs font-semibold bg-gray-100 dark:bg-zinc-900 text-black dark:text-white hover:bg-gray-200 dark:hover:bg-zinc-800 cursor-pointer">
                Edit Profil
            </button>
            <button onclick="confirmLogout()"
                    class="px-4 py-2 rounded-full text-xs font-medium border border-gray-300 dark:border-zinc-700 text-gray-700 dark:text-zinc-300 hover:bg-gray-100 dark:hover:bg-zinc-800 cursor-pointer">
                Keluar
            </button>
        `;
    } else {
        actionBox.innerHTML = `
            <button onclick="toggleFollowUser('${user.id}')"
                    class="px-6 py-2 rounded-full text-xs font-semibold transition cursor-pointer ${isFollowing ? 'border border-gray-300 dark:border-zinc-700 text-black dark:text-white' : 'btn-azure-gradient text-white'}">
                ${isFollowing ? 'Following' : '+ Follow'}
            </button>
        `;
    }

    const tabNotes = document.getElementById("prof-tab-notes");
    const tabLiked = document.getElementById("prof-tab-liked");
    const tabBoards = document.getElementById("prof-tab-boards");
    const tabDraft = document.getElementById("prof-tab-draft");

    if (isMe) {
        tabLiked.classList.remove("hidden");
        tabDraft.classList.remove("hidden");
    } else {
        tabLiked.classList.add("hidden");
        tabDraft.classList.add("hidden");
    }

    [tabNotes, tabLiked, tabBoards, tabDraft].forEach(t => {
        t.className = t.classList.contains("hidden")
            ? "hidden px-4 py-1.5 rounded-full text-xs font-medium bg-gray-100 dark:bg-zinc-900 text-gray-700 dark:text-zinc-300 cursor-pointer"
            : "px-4 py-1.5 rounded-full text-xs font-medium bg-gray-100 dark:bg-zinc-900 text-gray-700 dark:text-zinc-300 cursor-pointer";
    });

    const activeTabMap = { notes: tabNotes, liked: tabLiked, boards: tabBoards, draft: tabDraft };
    if (activeTabMap[state.profileTab]) {
        activeTabMap[state.profileTab].className = "px-4 py-1.5 rounded-full text-xs font-semibold bg-black text-white dark:bg-white dark:text-black cursor-pointer";
    }

    const area = document.getElementById("profile-content-area");

    if (state.profileTab === "notes") {
        if (userNotes.length === 0) {
            area.innerHTML = `<p class="text-xs text-gray-500 text-center py-10">Belum ada notes yang diposting.</p>`;
            return;
        }
        area.innerHTML = `<div class="grid grid-cols-2 md:grid-cols-3 gap-3.5 sm:gap-5">${userNotes.map((n, i) => createNoteCardHtml(n, `prof-note-${i}`, { compact: true })).join("")}</div>`;
        userNotes.forEach((n, i) => {
            const imgUrl = extractFirstImageUrl(n.Notes);
            if (imgUrl) applyImageBrightnessToCard(`prof-note-${i}`, imgUrl);
        });
        return;
    }

    if (state.profileTab === "liked" && isMe) {
        const likedNotes = state.notes.filter(n => (n.likes || []).includes(me.id));
        if (likedNotes.length === 0) {
            area.innerHTML = `<p class="text-xs text-gray-500 text-center py-10">Belum ada notes yang disukai.</p>`;
            return;
        }
        area.innerHTML = `<div class="grid grid-cols-2 md:grid-cols-3 gap-3.5 sm:gap-5">${likedNotes.map((n, i) => createNoteCardHtml(n, `liked-note-${i}`, { compact: true })).join("")}</div>`;
        likedNotes.forEach((n, i) => {
            const imgUrl = extractFirstImageUrl(n.Notes);
            if (imgUrl) applyImageBrightnessToCard(`liked-note-${i}`, imgUrl);
        });
        return;
    }

    if (state.profileTab === "boards") {
        const visibleBoards = state.boards.filter(b => b.ownerId === user.id && (isMe || b.isPublic));
        if (visibleBoards.length === 0) {
            area.innerHTML = `<p class="text-xs text-gray-500 text-center py-10">Belum ada papan ${isMe ? 'tersimpan' : 'publik'}.</p>`;
            return;
        }

        if (state.openedBoardId) {
            const openBoard = visibleBoards.find(b => b.id === state.openedBoardId);
            if (openBoard) {
                const boardNotes = state.notes.filter(n => openBoard.noteIds.includes(n.id));
                const isDark = isHexColorDark(openBoard.color || "#DBEAFE");
                const txtCls = isDark ? "text-white" : "text-black";
                area.innerHTML = `
                    <div class="mb-6">
                        <div onclick="toggleBoardStack('${openBoard.id}')"
                             style="background-color: ${openBoard.color || '#DBEAFE'};"
                             class="rounded-3xl p-5 sm:p-6 mb-5 cursor-pointer flex items-center justify-between shadow-sm ${txtCls}">
                            <div>
                                <span class="text-[11px] opacity-75 block mb-0.5">Klik papan ini untuk menutup kembali</span>
                                <h3 class="text-xl sm:text-2xl font-extrabold tracking-tight">${escapeHtml(openBoard.name)}</h3>
                            </div>
                            <span class="text-xs font-semibold px-3 py-1 rounded-full bg-black/10">Tutup ▴</span>
                        </div>

                        ${boardNotes.length > 0
                            ? `<div class="grid grid-cols-2 md:grid-cols-3 gap-3.5 sm:gap-5 animate-scatter">
                                ${boardNotes.map((n, i) => createNoteCardHtml(n, `board-open-note-${i}`, { compact: true })).join("")}
                               </div>`
                            : `<p class="text-xs text-gray-500 text-center py-8">Belum ada catatan di dalam papan ini.</p>`
                        }
                    </div>
                `;
                boardNotes.forEach((n, i) => {
                    const imgUrl = extractFirstImageUrl(n.Notes);
                    if (imgUrl) applyImageBrightnessToCard(`board-open-note-${i}`, imgUrl);
                });
                return;
            }
        }

        area.innerHTML = `
            <div class="grid grid-cols-2 md:grid-cols-3 gap-5 sm:gap-7 pt-2">
                ${visibleBoards.map(b => {
                    const bg = b.color || "#DBEAFE";
                    const isDark = isHexColorDark(bg);
                    const txtCls = isDark ? "text-white" : "text-black";
                    const boardLiked = me ? (b.likes || []).includes(me.id) : false;

                    return `
                        <div onclick="toggleBoardStack('${b.id}')" class="board-stack-wrap cursor-pointer pt-2 pb-2 px-1">
                            <div style="background-color: ${bg};" class="board-layer-back-1 absolute inset-1 rounded-[22px] opacity-55 border border-black/10 pointer-events-none"></div>
                            <div style="background-color: ${bg};" class="board-layer-back-2 absolute inset-1 rounded-[22px] opacity-75 border border-black/10 pointer-events-none"></div>

                            <div style="background-color: ${bg};"
                                 class="relative z-10 rounded-[22px] p-4 sm:p-5 min-h-[175px] flex flex-col justify-between shadow-md border border-black/10 ${txtCls}">
                                <div class="flex items-center justify-between">
                                    <span class="text-[10px] font-medium opacity-70">
                                        ${b.isPublic ? 'Publik' : 'Privat'} · ${b.noteIds.length}
                                    </span>
                                    ${isMe ? `
                                        <button type="button" onclick="openEditBoardModal('${b.id}', event)" aria-label="Pengaturan Papan"
                                                class="w-7 h-7 rounded-full hover:bg-black/10 flex items-center justify-center cursor-pointer">
                                            <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
                                                <circle cx="12" cy="5" r="1.8"></circle>
                                                <circle cx="12" cy="12" r="1.8"></circle>
                                                <circle cx="12" cy="19" r="1.8"></circle>
                                            </svg>
                                        </button>
                                    ` : ''}
                                </div>

                                <div class="my-auto text-center px-2">
                                    <h3 class="text-lg sm:text-xl font-extrabold tracking-tight leading-snug line-clamp-2">
                                        ${escapeHtml(b.name)}
                                    </h3>
                                </div>

                                <div class="flex items-center justify-end min-h-[20px]">
                                    ${b.isPublic ? `
                                        <button type="button" onclick="toggleLikeBoard('${b.id}', event)"
                                                class="inline-flex items-center gap-1 text-xs font-semibold hover:opacity-75 cursor-pointer">
                                            ${boardLiked
                                                ? `<svg class="w-4 h-4 text-red-500 fill-red-500" viewBox="0 0 24 24"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>`
                                                : `<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"/></svg>`
                                            }
                                            <span>${(b.likes || []).length}</span>
                                        </button>
                                    ` : ''}
                                </div>
                            </div>
                        </div>
                    `;
                }).join("")}
            </div>
        `;
        return;
    }

    if (state.profileTab === "draft" && isMe) {
        const draft = state.draftsByUser[me.id];
        if (!draft) {
            area.innerHTML = `<p class="text-xs text-gray-500 text-center py-10">Tidak ada draft tersimpan.</p>`;
            return;
        }
        const { heading, excerpt } = getNoteCardHeadingAndExcerpt(draft);
        area.innerHTML = `
            <div class="max-w-sm mx-auto">
                <div onclick="openEditorWithDraft()"
                     class="note-card bg-gray-100 dark:bg-zinc-900 border-2 border-dashed border-gray-300 dark:border-zinc-700 rounded-[22px] p-5 cursor-pointer">
                    <div class="flex items-center justify-between mb-3">
                        <span class="bg-amber-500 text-white text-[10px] font-bold px-2.5 py-0.5 rounded-full">Drafted</span>
                        <span class="text-[11px] text-gray-400">Ketuk untuk lanjutkan</span>
                    </div>
                    <h3 class="text-base font-bold text-black dark:text-white mb-1">${escapeHtml(heading)}</h3>
                    ${excerpt ? `<p class="text-xs text-gray-600 dark:text-zinc-400 line-clamp-2">${escapeHtml(excerpt)}</p>` : ""}
                </div>
            </div>
        `;
    }
}

function openEditProfileModal() {
    const me = getCurrentUser();
    if (!me) return;
    state.tempProfilePhoto = me.photoUrl || "";
    document.getElementById("edit-prof-name").value = me.name;
    document.getElementById("edit-prof-bio").value = me.bio || "";
    updateEditProfileAvatarPreview();
    openModal("edit-profile-modal");
}

function updateEditProfileAvatarPreview() {
    const me = getCurrentUser();
    const prev = document.getElementById("edit-prof-avatar-preview");
    const remBtn = document.getElementById("btn-remove-prof-photo");
    if (state.tempProfilePhoto) {
        prev.innerHTML = `<img src="${escapeHtml(state.tempProfilePhoto)}" class="w-full h-full object-cover">`;
        remBtn.classList.remove("hidden");
    } else {
        prev.textContent = (me ? me.name : "A").charAt(0).toUpperCase();
        remBtn.classList.add("hidden");
    }
}

function handleProfilePhotoFile(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    compressImageFile(file, 320, 0.8, (dataUrl) => {
        state.tempProfilePhoto = dataUrl;
        updateEditProfileAvatarPreview();
        event.target.value = "";
    });
}

function removeProfilePhoto() {
    state.tempProfilePhoto = "";
    updateEditProfileAvatarPreview();
}

async function saveProfileEdits(e) {
    e.preventDefault();
    const me = getCurrentUser();
    if (!me) return;

    const newName = document.getElementById("edit-prof-name").value.trim() || me.name;
    const newBio = document.getElementById("edit-prof-bio").value.trim();

    try {
        let finalPhotoUrl = state.tempProfilePhoto;
        if (finalPhotoUrl && finalPhotoUrl.startsWith("data:image/")) {
            finalPhotoUrl = await api.uploadDataUrlToBucket(finalPhotoUrl, STORAGE_BUCKETS.avatars, me.id);
        }

        await api.updateProfile(me.id, {
            name: newName,
            bio: newBio,
            photo_url: finalPhotoUrl
        });

        closeModal("edit-profile-modal");
        showToast("Profil diperbarui");
        await syncFromSupabase();
    } catch (err) {
        showToast("Gagal memperbarui profil");
    }
}

function openFollowListModal(type) {
    const user = getUserById(state.viewingProfileId);
    const me = getCurrentUser();
    const isMe = me && me.id === user.id;

    document.getElementById("follow-list-title").textContent = type === "followers" ? "Pengikut" : "Diikuti";
    const ids = type === "followers" ? (user.followers || []) : (user.following || []);
    const box = document.getElementById("follow-list-container");

    if (ids.length === 0) {
        box.innerHTML = `<p class="text-xs text-gray-500 text-center py-6">Daftar masih kosong.</p>`;
        openModal("follow-list-modal");
        return;
    }

    box.innerHTML = ids.map(uid => {
        const u = getUserById(uid);
        let actionBtn = "";
        if (isMe && type === "following") {
            actionBtn = `
                <button type="button" onclick="closeModal('follow-list-modal'); toggleFollowUser('${u.id}');"
                        class="text-[11px] font-medium px-3 py-1 rounded-full border border-gray-300 dark:border-zinc-700 text-gray-700 dark:text-zinc-300 cursor-pointer">
                    Following
                </button>
            `;
        }

        return `
            <div class="flex items-center justify-between gap-2 p-2 rounded-2xl hover:bg-gray-50 dark:hover:bg-zinc-800/60">
                <button type="button" onclick="closeModal('follow-list-modal'); openUserProfile('${u.id}');"
                        class="flex items-center gap-2.5 text-left min-w-0 cursor-pointer">
                    <span class="w-8 h-8 rounded-full bg-zinc-800 text-white text-xs font-bold flex items-center justify-center overflow-hidden flex-shrink-0">
                        ${u.photoUrl ? `<img src="${escapeHtml(u.photoUrl)}" class="w-full h-full object-cover">` : escapeHtml(u.name.charAt(0).toUpperCase())}
                    </span>
                    <div class="min-w-0">
                        <p class="text-xs font-bold text-black dark:text-white truncate">${escapeHtml(u.name)}</p>
                        <p class="text-[11px] text-gray-500 truncate">@${escapeHtml(u.username)}</p>
                    </div>
                </button>
                ${actionBtn}
            </div>
        `;
    }).join("");

    openModal("follow-list-modal");
}

// ==========================================
// RENDERER & HELPERS
// ==========================================
function formatInlineBold(escapedStr) {
    return escapedStr.replace(/\*\*(.+?)\*\*/g, '<strong class="font-bold">$1</strong>');
}

function renderFormattedNotes(notesRaw, isReaderMonochrome = false) {
    if (!notesRaw) return `<p class="text-black/60 dark:text-white/60 italic">Tidak ada konten catatan.</p>`;

    const lines = notesRaw.split(/\r?\n/);
    let html = "";
    let listType = null;
    let inlineImgGroup = [];

    const closeList = () => {
        if (listType === "ul") { html += `</ul>`; listType = null; }
        else if (listType === "ol") { html += `</ol>`; listType = null; }
    };

    const flushInlineImages = () => {
        if (inlineImgGroup.length === 0) return;
        html += `<div class="my-2 flex flex-wrap items-start gap-2.5">${inlineImgGroup.join("")}</div>`;
        inlineImgGroup = [];
    };

    lines.forEach(rawLine => {
        const line = rawLine.trim();
        if (!line) { closeList(); return; }

        const imgMatch = line.match(/^\(((?:https?:\/\/|data:image\/)[^\s)|]+)(?:\|w=(\d+))?\)$/);
        if (imgMatch) {
            closeList();
            const src = imgMatch[1];
            const widthPct = parseInt(imgMatch[2] || "100", 10);
            const isFull = widthPct >= 95;

            if (isReaderMonochrome) {
                const widthStyle = isFull ? "width: 100%;" : `width: calc(${widthPct}% - 0.5rem);`;
                const imgItem = `
                    <div style="${widthStyle}" class="overflow-hidden rounded-2xl border border-black/15 dark:border-white/20 bg-white dark:bg-black">
                        <img src="${escapeHtml(src)}" alt="Lampiran gambar"
                             class="w-full h-auto max-h-[480px] object-cover"
                             onerror="this.parentElement.style.display='none'">
                    </div>
                `;
                if (isFull) {
                    flushInlineImages();
                    html += `<div class="my-4">${imgItem}</div>`;
                } else {
                    inlineImgGroup.push(imgItem);
                }
            } else {
                const nodeHtml = buildImageNodeHtml(escapeHtml(src), escapeHtml(src), widthPct);
                if (isFull) {
                    flushInlineImages();
                    html += `<p>${nodeHtml}</p>`;
                } else {
                    inlineImgGroup.push(nodeHtml);
                }
            }
            return;
        }

        flushInlineImages();

        if (line === "===") {
            closeList();
            html += `<hr class="my-6 border-t border-black dark:border-white">`;
            return;
        }
        if (line.startsWith("### ")) {
            closeList();
            html += `<h2 class="text-2xl sm:text-3xl font-bold text-black dark:text-white pt-2 pb-0.5 tracking-tight">${formatInlineBold(escapeHtml(line.slice(4)))}</h2>`;
            return;
        }
        if (line.startsWith("## ")) {
            closeList();
            html += `<h3 class="text-xl sm:text-2xl font-semibold text-black dark:text-white pt-1.5">${formatInlineBold(escapeHtml(line.slice(3)))}</h3>`;
            return;
        }
        if (line.startsWith("# ")) {
            closeList();
            html += `<h4 class="text-base sm:text-lg font-bold text-black dark:text-white pt-1">${formatInlineBold(escapeHtml(line.slice(2)))}</h4>`;
            return;
        }

        const olMatch = line.match(/^(\d+)\.\s+(.*)$/);
        if (olMatch) {
            if (listType !== "ol") {
                closeList();
                html += `<ol style="list-style-type: decimal;" class="list-decimal pl-6 space-y-1.5 my-2">`;
                listType = "ol";
            }
            html += `<li>${formatInlineBold(escapeHtml(olMatch[2]))}</li>`;
            return;
        }
        
        const ulMatch = line.match(/^(?:\*|-)\s+(.*)$/);
        if (ulMatch) {
            if (listType !== "ul") {
                closeList();
                html += `<ul style="list-style-type: disc;" class="list-disc pl-6 space-y-1.5 my-2">`;
                listType = "ul";
        }
    html += `<li>${formatInlineBold(escapeHtml(ulMatch[1]))}</li>`;
    return;
}

        closeList();
        html += `<p class="text-black dark:text-white leading-relaxed">${formatInlineBold(escapeHtml(line))}</p>`;
    });

    closeList();
    flushInlineImages();
    return html;
}

function extractFirstImageUrl(notesRaw) {
    if (!notesRaw) return null;
    for (const line of notesRaw.split(/\r?\n/)) {
        const m = line.trim().match(/^\(((?:https?:\/\/|data:image\/)[^\s)|]+)(?:\|w=\d+)?\)$/);
        if (m) return m[1];
    }
    return null;
}

function normalizeHexColor(hex) {
    if (!hex || typeof hex !== "string") return "";
    let clean = hex.trim();
    if (!clean.startsWith("#")) clean = "#" + clean;
    if (/^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/.test(clean)) {
        if (clean.length === 4) clean = "#" + clean[1]+clean[1] + clean[2]+clean[2] + clean[3]+clean[3];
        return clean.toUpperCase();
    }
    return "";
}

function isHexColorDark(hex) {
    const clean = normalizeHexColor(hex);
    if (!clean) return false;
    const r = parseInt(clean.slice(1, 3), 16);
    const g = parseInt(clean.slice(3, 5), 16);
    const b = parseInt(clean.slice(5, 7), 16);
    return ((r * 299) + (g * 587) + (b * 114)) / 1000 < 140;
}

function applyImageBrightnessToCard(cardId, imgUrl) {
    const cardEl = document.getElementById(cardId);
    if (!cardEl) return;
    if (imageLuminanceCache[imgUrl] !== undefined) {
        setCardContrastMode(cardEl, imageLuminanceCache[imgUrl]);
        return;
    }
    const img = new Image();
    img.crossOrigin = "Anonymous";
    img.onload = function () {
        try {
            const canvas = document.createElement("canvas");
            canvas.width = 20; canvas.height = 20;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0, 20, 20);
            const data = ctx.getImageData(0, 0, 20, 20).data;
            let sum = 0, count = 0;
            for (let i = 0; i < data.length; i += 4) {
                sum += (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
                count++;
            }
            const isDark = (sum / count) < 145;
            imageLuminanceCache[imgUrl] = isDark;
            setCardContrastMode(cardEl, isDark);
        } catch (e) {
            setCardContrastMode(cardEl, true);
        }
    };
    img.onerror = () => setCardContrastMode(cardEl, true);
    img.src = imgUrl;
}

function setCardContrastMode(cardEl, isDarkBg) {
    const overlay = cardEl.querySelector(".card-blur-overlay");
    const targets = cardEl.querySelectorAll(".card-author, .card-title, .card-excerpt, .card-date, .card-actions");
    const followBtn = cardEl.querySelector(".card-follow-btn");

    if (isDarkBg) {
        if (overlay) overlay.style.background = "linear-gradient(180deg, rgba(15,23,42,0.44) 0%, rgba(15,23,42,0.78) 100%)";
        targets.forEach(el => { el.classList.remove("text-black", "text-black/80", "text-black/70"); el.classList.add("text-white"); });
        if (followBtn && followBtn.textContent.trim() === "Following") {
            followBtn.className = "card-follow-btn text-[10px] font-semibold px-2.5 py-0.5 rounded-full transition cursor-pointer border border-white/60 text-white";
        }
    } else {
        if (overlay) overlay.style.background = "linear-gradient(180deg, rgba(255,255,255,0.52) 0%, rgba(255,255,255,0.82) 100%)";
        targets.forEach(el => { el.classList.remove("text-white", "text-white/90", "text-white/75"); el.classList.add("text-black"); });
        if (followBtn && followBtn.textContent.trim() === "Following") {
            followBtn.className = "card-follow-btn text-[10px] font-semibold px-2.5 py-0.5 rounded-full transition cursor-pointer border border-black/50 text-black";
        }
    }
}

function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove("hidden");
    el.classList.add("flex");
}

function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add("hidden");
    el.classList.remove("flex");
}

function escapeHtml(str) {
    if (!str) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function renderAll() {
    renderAccountUI();
    renderTags();
    renderFeed();
}

// Ekspos fungsi ke window agar atribut onclick di index.html tetap bekerja pada ES Module
Object.assign(window, {
    toggleTheme, enterMainApp, showIntroPage, switchMainView, navigateToNav,
    toggleSidebar, toggleMobileSidebar, openMobileSidebar, closeMobileSidebar,
    handleSearchInput, toggleTagFilter, clearFilters, setFeedMode,
    openAuthModal, switchAuthMode, submitAuthForm, confirmLogout,
    handleCreateNoteClick, openFreshEditor, openEditorWithDraft, selectEditorColor,
    applyVisualFormat, triggerNoteImageUpload, handleNoteImageFile,
    setCropAspectRatio, setCropImageSize, applyCropAndInsertImage, deleteEditingImageFromEditor,
    handleTagKeydown, handleTagSpaceInput, removeTagChip,
    attemptCloseEditor, confirmSaveDraftAndClose, confirmDiscardAndClose,
    saveCurrentAsDraft, publishEditorNote,
    toggleFollowUser, toggleLikeNote, openNoteReader, confirmDeleteNote,
    scrollToComments, backFromReader, startReplyToComment, cancelReply, submitComment,
    openBoardSaveModal, toggleNoteInBoard, setNewBoardVisibility, setNewBoardColor,
    createBoardAndSaveNote, toggleBoardStack, toggleLikeBoard, openEditBoardModal,
    setEditBoardVisibility, setEditBoardColor, saveBoardEdits, deleteEditingBoard,
    openShareModal, copyNoteLink, nativeShareNoteLink, copyNoteTextWithWatermark,
    openMyProfile, openUserProfile, setProfileTab, openEditProfileModal,
    handleProfilePhotoFile, removeProfilePhoto, saveProfileEdits, openFollowListModal,
    openModal, closeModal
});

window.addEventListener("resize", () => {
    updateNavBubble(state.activeNavTab);
    if (window.innerWidth >= 768) {
        const backdrop = document.getElementById("mobile-nav-backdrop");
        if (backdrop) backdrop.classList.add("hidden", "opacity-0");
        state.isMobileSidebarOpen = false;
    }
});

window.addEventListener("DOMContentLoaded", async () => {
    try {
        initTheme();
        initVisualEditorListeners();
        initCropperPointerEvents();
        renderAll();
        updateNavBubble("home");
    } catch (e) {
        console.error("Init UI error:", e);
    }

    await syncFromSupabase();

    if (window.location.hash.startsWith("#note=")) {
        const sharedId = decodeURIComponent(window.location.hash.slice(6));
        if (state.notes.some(n => n.id === sharedId)) {
            enterMainApp();
            openNoteReader(sharedId, false);
        }
    }
});

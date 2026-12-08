// js/api.js
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY, STORAGE_BUCKETS } from "./config.js";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ==========================================
// AUTH & PROFILES
// ==========================================
export async function getSessionUser() {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user) return null;
    return data.user;
}

export async function registerUser({ email, password, name, username }) {
    const cleanUsername = username.toLowerCase().replace(/[^a-z0-9_]/g, "");
    const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
            data: { name, username: cleanUsername }
        }
    });
    if (error) throw error;

    if (data.user) {
        const { error: profErr } = await supabase.from("profiles").insert({
            id: data.user.id,
            name: name || "Pengguna Baru",
            username: cleanUsername || `user_${data.user.id.slice(0, 6)}`,
            bio: "",
            photo_url: ""
        });
        if (profErr) throw profErr;
    }
    return data;
}

export async function loginUser({ email, password }) {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data;
}

export async function logoutUser() {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
}

export async function fetchAllProfiles() {
    const { data, error } = await supabase.from("profiles").select("*");
    if (error) throw error;
    return data || [];
}

export async function updateProfile(userId, { name, bio, photo_url }) {
    const { data, error } = await supabase
        .from("profiles")
        .update({ name, bio, photo_url })
        .eq("id", userId)
        .select()
        .single();
    if (error) throw error;
    return data;
}

// ==========================================
// STORAGE IMAGE UPLOAD
// ==========================================
export async function uploadDataUrlToBucket(dataUrl, bucketName, folderPath = "") {
    if (!dataUrl || !dataUrl.startsWith("data:image/")) return dataUrl;

    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const ext = blob.type.split("/")[1] || "jpg";
    const fileName = `${folderPath ? folderPath + "/" : ""}${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

    const { error: upErr } = await supabase.storage
        .from(bucketName)
        .upload(fileName, blob, { contentType: blob.type, upsert: false });
    if (upErr) throw upErr;

    const { data: pubData } = supabase.storage.from(bucketName).getPublicUrl(fileName);
    return pubData.publicUrl;
}

export async function resolveNoteImagesBeforeSave(notesBody, userId) {
    if (!notesBody) return "";
    const lines = notesBody.split(/\r?\n/);
    const resolved = [];

    for (const line of lines) {
        const trimmed = line.trim();
        const match = trimmed.match(/^\((data:image\/[^\s)|]+)(?:\|w=(\d+))?\)$/);
        if (match) {
            const publicUrl = await uploadDataUrlToBucket(match[1], STORAGE_BUCKETS.noteImages, userId);
            resolved.push(match[2] ? `(${publicUrl}|w=${match[2]})` : `(${publicUrl})`);
        } else {
            resolved.push(line);
        }
    }
    return resolved.join("\n");
}

// ==========================================
// NOTES, LIKES, COMMENTS & FOLLOWS
// ==========================================
export async function fetchAllAppData() {
    const [profilesRes, notesRes, likesRes, commentsRes, followsRes, boardsRes, boardNotesRes, boardLikesRes] = await Promise.all([
        supabase.from("profiles").select("*"),
        supabase.from("notes").select("*").order("created_at", { ascending: false }),
        supabase.from("note_likes").select("*"),
        supabase.from("comments").select("*").order("created_at", { ascending: true }),
        supabase.from("follows").select("*"),
        supabase.from("boards").select("*").order("created_at", { ascending: false }),
        supabase.from("board_notes").select("*"),
        supabase.from("board_likes").select("*")
    ]);

    if (notesRes.error) throw notesRes.error;
    return {
        profiles: profilesRes.data || [],
        notes: notesRes.data || [],
        likes: likesRes.data || [],
        comments: commentsRes.data || [],
        follows: followsRes.data || [],
        boards: boardsRes.data || [],
        boardNotes: boardNotesRes.data || [],
        boardLikes: boardLikesRes.data || []
    };
}

export async function createNote({ authorId, topic, notesBody, tags, colourCard }) {
    const finalBody = await resolveNoteImagesBeforeSave(notesBody, authorId);
    const { data, error } = await supabase
        .from("notes")
        .insert({
            author_id: authorId,
            topic: topic || "",
            notes_body: finalBody,
            tags: tags || [],
            colour_card: colourCard || ""
        })
        .select()
        .single();
    if (error) throw error;
    return data;
}

export async function deleteNoteById(noteId) {
    const { error } = await supabase.from("notes").delete().eq("id", noteId);
    if (error) throw error;
}

export async function toggleNoteLike(userId, noteId, currentlyLiked) {
    if (currentlyLiked) {
        const { error } = await supabase.from("note_likes").delete().eq("user_id", userId).eq("note_id", noteId);
        if (error) throw error;
    } else {
        const { error } = await supabase.from("note_likes").insert({ user_id: userId, note_id: noteId });
        if (error) throw error;
    }
}

export async function addComment({ noteId, userId, content, parentId = null }) {
    const { data, error } = await supabase
        .from("comments")
        .insert({ note_id: noteId, user_id: userId, content, parent_id: parentId })
        .select()
        .single();
    if (error) throw error;
    return data;
}

export async function setFollowRelation(followerId, followingId, shouldFollow) {
    if (shouldFollow) {
        const { error } = await supabase.from("follows").insert({ follower_id: followerId, following_id: followingId });
        if (error) throw error;
    } else {
        const { error } = await supabase.from("follows").delete().eq("follower_id", followerId).eq("following_id", followingId);
        if (error) throw error;
    }
}

// ==========================================
// BOARDS & BOARD NOTES
// ==========================================
export async function createBoard({ ownerId, name, color, isPublic, initialNoteId = null }) {
    const { data, error } = await supabase
        .from("boards")
        .insert({ owner_id: ownerId, name, color, is_public: isPublic })
        .select()
        .single();
    if (error) throw error;

    if (initialNoteId && data) {
        await supabase.from("board_notes").insert({ board_id: data.id, note_id: initialNoteId });
    }
    return data;
}

export async function toggleNoteOnBoard(boardId, noteId, exists) {
    if (exists) {
        const { error } = await supabase.from("board_notes").delete().eq("board_id", boardId).eq("note_id", noteId);
        if (error) throw error;
    } else {
        const { error } = await supabase.from("board_notes").insert({ board_id: boardId, note_id: noteId });
        if (error) throw error;
    }
}

export async function updateBoard(boardId, { name, color, is_public }) {
    const { error } = await supabase.from("boards").update({ name, color, is_public }).eq("id", boardId);
    if (error) throw error;
}

export async function deleteBoard(boardId) {
    const { error } = await supabase.from("boards").delete().eq("id", boardId);
    if (error) throw error;
}

export async function toggleBoardLike(userId, boardId, currentlyLiked) {
    if (currentlyLiked) {
        const { error } = await supabase.from("board_likes").delete().eq("user_id", userId).eq("board_id", boardId);
        if (error) throw error;
    } else {
        const { error } = await supabase.from("board_likes").insert({ user_id: userId, board_id: boardId });
        if (error) throw error;
    }
}


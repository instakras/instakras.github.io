import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

window.addEventListener("error", (e) => console.error("JS Error:", e.message, e.filename, e.lineno));
window.addEventListener("unhandledrejection", (e) => console.error("Promise Error:", e.reason));

const SUPABASE_URL = "https://ucdadyhxdvlhnujzmzpv.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_AaxMyLmOJRllADop06GUBw_zHZBQvb1";
const SITE_URL = "https://instakras.github.io";

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentUser = null;
let currentFeedMode = "all";
let currentProfileSub = "posts";
let favoriteTags = [];
let activeTagFilter = null;
let editingPostId = null;
let activeCommentsPostId = null;
let activePrefPostId = null;
let activeSharePost = null;
let activeChatPartnerId = null;

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function isVideoUrl(url) {
  return /\.(mp4|webm|ogg|mov|m4v)(\?|#|$)/i.test(String(url || ""));
}

function renderReelMedia(post) {
  if (!post.image_url) {
    return `<div class="reel-text-fallback">${esc(post.caption || "منشور")}</div>`;
  }
  if (isVideoUrl(post.image_url)) {
    return `<video class="reel-media" src="${esc(post.image_url)}" controls loop playsinline preload="metadata"></video>`;
  }
  return `<img class="reel-media" src="${esc(post.image_url)}" alt="" loading="lazy" />`;
}

function renderTile(post) {
  if (post.image_url && isVideoUrl(post.image_url)) {
    return `<div class="grid-tile" data-pid="${esc(post.id)}"><span class="video-badge">▶ فيديو</span><video src="${esc(post.image_url)}" muted playsinline preload="metadata"></video></div>`;
  }
  if (post.image_url) {
    return `<div class="grid-tile" data-pid="${esc(post.id)}"><img src="${esc(post.image_url)}" alt="" loading="lazy" /></div>`;
  }
  return `<div class="grid-tile text-tile" data-pid="${esc(post.id)}">${esc(post.caption || "منشور")}</div>`;
}

function toast(message) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = message;
  el.classList.remove("hidden");
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => el.classList.add("hidden"), 2600);
}

function openModal(id) { document.getElementById(id)?.classList.remove("hidden"); }
function closeModal(id) { document.getElementById(id)?.classList.add("hidden"); }

function updateAuthUI() {
  document.getElementById("openAuthBtn")?.classList.toggle("hidden", Boolean(currentUser));
  document.getElementById("logoutBtn")?.classList.toggle("hidden", !currentUser);
}

async function ensureUser() {
  if (currentUser) return currentUser;
  const { data: { session } } = await supabase.auth.getSession();
  currentUser = session?.user || null;
  updateAuthUI();
  return currentUser;
}

async function requireAuth() {
  const user = await ensureUser();
  if (user) return true;
  toast("سجّل الدخول أولاً");
  openModal("authModal");
  return false;
}

function extractTags(text) {
  const matches = String(text || "").match(/#[\p{L}\p{N}_]+/gu) || [];
  return [...new Set(matches.map((t) => t.toLowerCase()))];
}

async function fetchProfilesMap(userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const { data } = await supabase.from("profiles").select("id, full_name, username, avatar_url, bio").in("id", ids);
  return new Map((data || []).map((p) => [p.id, p]));
}

async function toggleFollow(targetUserId) {
  if (!(await requireAuth())) return;
  if (!targetUserId || targetUserId === currentUser.id) return;

  const { data: existing, error: selErr } = await supabase
    .from("follows")
    .select("follower_id")
    .eq("follower_id", currentUser.id)
    .eq("following_id", targetUserId)
    .maybeSingle();
  if (selErr) return toast("تعذر التحقق من المتابعة: " + selErr.message);

  if (existing) {
    const { error } = await supabase.from("follows").delete().eq("follower_id", currentUser.id).eq("following_id", targetUserId);
    if (error) return toast("تعذر إلغاء المتابعة: " + error.message);
    toast("تم إلغاء المتابعة");
  } else {
    const { error } = await supabase.from("follows").insert({ follower_id: currentUser.id, following_id: targetUserId });
    if (error) return toast("تعذر المتابعة: " + error.message);
    toast("تمت المتابعة");
  }
  await loadFeed();
  await loadProfile();
}

// Modals close & backdrop
document.querySelectorAll("[data-close]").forEach((btn) => btn.addEventListener("click", () => closeModal(btn.dataset.close)));
document.querySelectorAll(".modal").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m) m.classList.add("hidden"); }));

// Nav
document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const targetTab = btn.dataset.tab;
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".tab-panel").forEach((p) => {
      p.classList.toggle("hidden", p.id !== targetTab);
      p.classList.toggle("active", p.id === targetTab);
    });
    if (targetTab === "tab-feed") await loadFeed();
    if (targetTab === "tab-explore") await loadExplore();
    if (targetTab === "tab-profile") await loadProfile();
  });
});

// Topbar
document.getElementById("openCreateBtn")?.addEventListener("click", async () => { if (await requireAuth()) openModal("createModal"); });
document.getElementById("openAuthBtn")?.addEventListener("click", () => openModal("authModal"));
document.getElementById("logoutBtn")?.addEventListener("click", async () => {
  await supabase.auth.signOut();
  currentUser = null;
  updateAuthUI();
  toast("تم تسجيل الخروج");
  await initApp();
});
document.getElementById("openInboxBtn")?.addEventListener("click", async () => {
  if (await requireAuth()) await openInboxModal();
});

// Auth
document.getElementById("authForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = document.getElementById("authEmail").value.trim();
  const password = document.getElementById("authPassword").value;
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return toast("فشل الدخول: " + error.message);
  currentUser = data.user;
  updateAuthUI();
  closeModal("authModal");
  toast("تم تسجيل الدخول");
  await initApp();
});

document.getElementById("signupBtn")?.addEventListener("click", async () => {
  const email = document.getElementById("authEmail").value.trim();
  const password = document.getElementById("authPassword").value;
  if (!email || password.length < 6) return toast("أدخل بريداً صحيحاً وكلمة مرور 6 أحرف على الأقل");
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) return toast("تعذر إنشاء الحساب: " + error.message);
  if (data.session) {
    currentUser = data.user;
    updateAuthUI();
    closeModal("authModal");
    toast("تم إنشاء الحساب وتسجيل الدخول");
    await initApp();
  } else {
    toast("تم إرسال رابط التأكيد إلى بريدك الإلكتروني");
  }
});

// Feed chips & profile sub-tabs
document.querySelectorAll(".chip[data-feed]").forEach((chip) => {
  chip.addEventListener("click", async () => {
    document.querySelectorAll(".chip[data-feed]").forEach((c) => c.classList.toggle("active", c === chip));
    currentFeedMode = chip.dataset.feed;
    if (currentFeedMode === "interests" && currentUser) await loadFavoriteTags();
    await loadFeed();
  });
});

document.querySelectorAll(".tab-sub").forEach((btn) => {
  btn.addEventListener("click", async () => {
    document.querySelectorAll(".tab-sub").forEach((b) => b.classList.toggle("active", b === btn));
    currentProfileSub = btn.dataset.sub;
    await loadProfile();
  });
});

// Favorite hashtags
async function loadFavoriteTags() {
  if (!currentUser) { favoriteTags = []; renderFavoriteTags(); return; }
  const { data } = await supabase.from("favorite_hashtags").select("tag").eq("user_id", currentUser.id).order("created_at", { ascending: false });
  favoriteTags = (data || []).map((r) => r.tag);
  renderFavoriteTags();
}

function renderFavoriteTags() {
  const box = document.getElementById("favoriteTagsList");
  if (!box) return;
  if (!favoriteTags.length) { box.innerHTML = `<span class="muted">أضف هاشتاغات لتخصيص منشوراتك.</span>`; return; }
  box.innerHTML = favoriteTags.map((tag) => `<button type="button" class="tag-pill ${activeTagFilter === tag ? "active" : ""}" data-tag="${esc(tag)}">${esc(tag)} ✕</button>`).join("");
  box.querySelectorAll(".tag-pill").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!(await requireAuth())) return;
      const tag = btn.dataset.tag;
      if (activeTagFilter === tag) { activeTagFilter = null; renderFavoriteTags(); await loadFeed(); return; }
      await supabase.from("favorite_hashtags").delete().eq("user_id", currentUser.id).eq("tag", tag);
      activeTagFilter = null;
      await loadFavoriteTags();
      await loadFeed();
    });
  });
}

document.getElementById("addHashtagForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!(await requireAuth())) return;
  const input = document.getElementById("hashtagInput");
  let tag = (input?.value || "").trim().toLowerCase();
  if (!tag) return;
  if (!tag.startsWith("#")) tag = "#" + tag;
  const { error } = await supabase.from("favorite_hashtags").upsert({ user_id: currentUser.id, tag }, { onConflict: "user_id,tag" });
  if (error) return toast("تعذر حفظ الهاشتاغ: " + error.message);
  input.value = "";
  activeTagFilter = tag;
  toast("تم حفظ الهاشتاغ");
  await loadFavoriteTags();
  await loadFeed();
});

// Create post
document.getElementById("createPostForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');
  if (!(await requireAuth())) return;

  const file = document.getElementById("postFileInput").files[0];
  let imageUrl = document.getElementById("postImageUrl").value.trim() || null;
  const caption = document.getElementById("postCaption").value.trim();
  if (!file && !imageUrl && !caption) return toast("أضف صورة أو فيديو أو وصفاً للنشر");

  try {
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "جاري الرفع والنشر..."; }
    if (file) {
      const isVid = file.type.startsWith("video/");
      const defaultExt = isVid ? "mp4" : "jpg";
      const ext = (file.name.split(".").pop() || defaultExt).toLowerCase().replace(/[^a-z0-9]/g, "") || defaultExt;
      const path = `${currentUser.id}/${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from("posts-media").upload(path, file, { contentType: file.type || (isVid ? "video/mp4" : "image/jpeg"), upsert: false });
      if (upErr) return toast("فشل رفع الملف: " + upErr.message);
      imageUrl = supabase.storage.from("posts-media").getPublicUrl(path).data.publicUrl;
    }
    const { error } = await supabase.from("posts").insert({ user_id: currentUser.id, caption, image_url: imageUrl });
    if (error) return toast("فشل النشر: " + error.message);
    e.target.reset();
    closeModal("createModal");
    toast("تم نشر المنشور");
    await loadFeed();
    await loadProfile();
  } finally {
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "نشر"; }
  }
});

// Load Feed (Instagram Reels vertical fullscreen layout)
async function loadFeed() {
  document.getElementById("interestsBar")?.classList.toggle("hidden", currentFeedMode !== "interests");
  const list = document.getElementById("feedList");
  if (!list) return;

  const { data: posts, error } = await supabase.from("posts").select("id, user_id, caption, image_url, created_at").order("created_at", { ascending: false }).limit(50);
  if (error) { list.innerHTML = `<p class="muted">تعذر تحميل المنشورات: ${esc(error.message)}</p>`; return; }

  let filtered = posts || [];
  if (currentFeedMode === "following" && currentUser) {
    const { data: follows } = await supabase.from("follows").select("following_id").eq("follower_id", currentUser.id);
    const ids = new Set((follows || []).map((f) => f.following_id));
    filtered = filtered.filter((p) => ids.has(p.user_id) || p.user_id === currentUser.id);
  }
  if (currentFeedMode === "interests") {
    const activeTags = activeTagFilter ? [activeTagFilter] : favoriteTags;
    filtered = filtered.filter((p) => {
      const tags = extractTags(p.caption);
      const matchesTag = activeTags.some((t) => tags.includes(t));
      const isOwn = currentUser && p.user_id === currentUser.id;
      return activeTags.length ? matchesTag || isOwn : true;
    });
  }
  if (!filtered.length) { list.innerHTML = `<p class="muted" style="padding:16px;">لا توجد منشورات مطابقة حالياً.</p>`; return; }

  const authorIds = [...new Set(filtered.map((p) => p.user_id).filter(Boolean))];
  const postIds = filtered.map((p) => p.id);

  const [profileMap, { data: likes }, { data: comments }, { data: saved }, { data: reposts }, { data: allFollows }, { data: prefs }] = await Promise.all([
    fetchProfilesMap(authorIds),
    supabase.from("likes").select("post_id, user_id").in("post_id", postIds),
    supabase.from("comments").select("post_id").in("post_id", postIds),
    currentUser ? supabase.from("saved_posts").select("post_id").eq("user_id", currentUser.id).in("post_id", postIds) : Promise.resolve({ data: [] }),
    supabase.from("reposts").select("post_id, user_id").in("post_id", postIds),
    authorIds.length ? supabase.from("follows").select("follower_id, following_id").in("following_id", authorIds) : Promise.resolve({ data: [] }),
    currentUser ? supabase.from("post_preferences").select("post_id, status").eq("user_id", currentUser.id).in("post_id", postIds) : Promise.resolve({ data: [] })
  ]);

  const likeMap = new Map(); const likedByMe = new Set();
  (likes || []).forEach((l) => { likeMap.set(l.post_id, (likeMap.get(l.post_id) || 0) + 1); if (currentUser && l.user_id === currentUser.id) likedByMe.add(l.post_id); });

  const commentMap = new Map();
  (comments || []).forEach((c) => commentMap.set(c.post_id, (commentMap.get(c.post_id) || 0) + 1));

  const repostMap = new Map(); const repostedByMe = new Set();
  (reposts || []).forEach((r) => { repostMap.set(r.post_id, (repostMap.get(r.post_id) || 0) + 1); if (currentUser && r.user_id === currentUser.id) repostedByMe.add(r.post_id); });

  const savedSet = new Set((saved || []).map((s) => s.post_id));
  const prefMap = new Map((prefs || []).map((pr) => [pr.post_id, pr.status]));

  const followerCountMap = new Map(); const followingSet = new Set();
  (allFollows || []).forEach((f) => { followerCountMap.set(f.following_id, (followerCountMap.get(f.following_id) || 0) + 1); if (currentUser && f.follower_id === currentUser.id) followingSet.add(f.following_id); });

  list.innerHTML = filtered.map((p) => {
    const author = profileMap.get(p.user_id);
    const username = author?.username || "user";
    const isSelf = Boolean(currentUser && p.user_id === currentUser.id);
    const isFollowing = followingSet.has(p.user_id);
    const followersCount = followerCountMap.get(p.user_id) || 0;
    const prefStatus = prefMap.get(p.id);

    return `
      <article class="reel-card" data-pid="${esc(p.id)}">
        ${renderReelMedia(p)}
        <div class="reel-gradient"></div>

        <div class="reel-rail">
          <div class="rail-item">
            <button type="button" class="rail-btn like-btn ${likedByMe.has(p.id) ? "active" : ""}" data-pid="${esc(p.id)}">♥</button>
            <span class="rail-count">${likeMap.get(p.id) || 0}</span>
          </div>
          <div class="rail-item">
            <button type="button" class="rail-btn comment-btn" data-pid="${esc(p.id)}">💬</button>
            <span class="rail-count">${commentMap.get(p.id) || 0}</span>
          </div>
          <div class="rail-item">
            <button type="button" class="rail-btn repost-btn ${repostedByMe.has(p.id) ? "active" : ""}" data-pid="${esc(p.id)}">🔁</button>
            <span class="rail-count">${repostMap.get(p.id) || 0}</span>
          </div>
          <div class="rail-item">
            <button type="button" class="rail-btn share-btn" data-pid="${esc(p.id)}" data-caption="${esc(p.caption || "")}">➤</button>
            <span class="rail-count">مشاركة</span>
          </div>
          <div class="rail-item">
            <button type="button" class="rail-btn save-btn ${savedSet.has(p.id) ? "saved" : ""}" data-pid="${esc(p.id)}">🔖</button>
            <span class="rail-count">${savedSet.has(p.id) ? "محفوظ" : "حفظ"}</span>
          </div>
          <div class="rail-item">
            <button type="button" class="rail-btn pref-btn" data-pid="${esc(p.id)}">☰</button>
            <span class="rail-count">خيارات</span>
          </div>
        </div>

        <div class="reel-meta">
          <div class="reel-author-row">
            <button type="button" class="reel-author-trigger" data-uid="${esc(p.user_id)}">
              <img class="avatar-sm" src="${esc(author?.avatar_url || "")}" alt="" />
              <span>@${esc(username)}</span>
              <span class="muted">· ${followersCount} متابع</span>
            </button>
            ${!isSelf ? `<button type="button" class="follow-btn ${isFollowing ? "following" : ""}" data-uid="${esc(p.user_id)}">${isFollowing ? "متابَع" : "متابعة"}</button>` : ""}
          </div>
          <p class="reel-caption">${esc(p.caption || "")}</p>
          ${prefStatus ? `<div class="pref-badge">${prefStatus === "interested" ? "✓ مهتم بهذا المحتوى" : "✕ غير مهتم بهذا المحتوى"}</div>` : ""}
        </div>
      </article>`;
  }).join("");

  list.querySelectorAll(".reel-author-trigger").forEach((b) => b.addEventListener("click", () => openAuthorModal(b.dataset.uid)));
  list.querySelectorAll(".follow-btn").forEach((b) => b.addEventListener("click", async (e) => { e.stopPropagation(); await toggleFollow(b.dataset.uid); }));

  list.querySelectorAll(".like-btn").forEach((b) => b.addEventListener("click", async () => {
    if (!(await requireAuth())) return;
    const pid = b.dataset.pid;
    const res = likedByMe.has(pid) ? await supabase.from("likes").delete().eq("post_id", pid).eq("user_id", currentUser.id) : await supabase.from("likes").insert({ post_id: pid, user_id: currentUser.id });
    if (res.error) return toast("تعذر تحديث اللايك: " + res.error.message);
    await loadFeed();
  }));

  list.querySelectorAll(".repost-btn").forEach((b) => b.addEventListener("click", async () => {
    if (!(await requireAuth())) return;
    const pid = b.dataset.pid;
    const res = repostedByMe.has(pid) ? await supabase.from("reposts").delete().eq("post_id", pid).eq("user_id", currentUser.id) : await supabase.from("reposts").insert({ post_id: pid, user_id: currentUser.id });
    if (res.error) return toast("تعذر إعادة النشر: " + res.error.message);
    toast(repostedByMe.has(pid) ? "تم إلغاء إعادة النشر" : "تمت إعادة النشر");
    await loadFeed();
    await loadProfile();
  }));

  list.querySelectorAll(".share-btn").forEach((b) => b.addEventListener("click", () => {
    activeSharePost = { id: b.dataset.pid, caption: b.dataset.caption, url: `${SITE_URL}/?post=${b.dataset.pid}` };
    openModal("shareModal");
  }));

  list.querySelectorAll(".save-btn").forEach((b) => b.addEventListener("click", async () => {
    if (!(await requireAuth())) return;
    const pid = b.dataset.pid;
    const res = savedSet.has(pid) ? await supabase.from("saved_posts").delete().eq("post_id", pid).eq("user_id", currentUser.id) : await supabase.from("saved_posts").insert({ post_id: pid, user_id: currentUser.id });
    if (res.error) return toast("تعذر الحفظ: " + res.error.message);
    await loadFeed();
    await loadProfile();
  }));

  list.querySelectorAll(".pref-btn").forEach((b) => b.addEventListener("click", async () => {
    if (!(await requireAuth())) return;
    activePrefPostId = b.dataset.pid;
    openModal("prefModal");
  }));

  list.querySelectorAll(".comment-btn").forEach((b) => b.addEventListener("click", () => openCommentsModal(b.dataset.pid)));
}

// Share modal actions
document.getElementById("copyShareLinkBtn")?.addEventListener("click", async () => {
  if (!activeSharePost) return;
  await navigator.clipboard?.writeText(activeSharePost.url);
  toast("تم نسخ الرابط");
  closeModal("shareModal");
});

document.getElementById("nativeShareBtn")?.addEventListener("click", async () => {
  if (!activeSharePost) return;
  if (navigator.share) {
    await navigator.share({ title: "INSTAKRAS", text: activeSharePost.caption || "", url: activeSharePost.url }).catch(() => {});
  } else {
    await navigator.clipboard?.writeText(activeSharePost.url);
    toast("تم نسخ الرابط للمشاركة");
  }
  closeModal("shareModal");
});

// Preference modal actions (مهتم / غير مهتم)
async function savePreference(status) {
  if (!activePrefPostId || !(await requireAuth())) return;
  const { error } = await supabase.from("post_preferences").upsert({ post_id: activePrefPostId, user_id: currentUser.id, status, updated_at: new Date().toISOString() }, { onConflict: "post_id,user_id" });
  if (error) return toast("تعذر حفظ التفضيل: " + error.message);
  closeModal("prefModal");
  toast(status === "interested" ? "تم تسجيلك كمهتم" : "تم تسجيلك كغير مهتم");
  await loadFeed();
}
document.getElementById("markInterestedBtn")?.addEventListener("click", () => savePreference("interested"));
document.getElementById("markNotInterestedBtn")?.addEventListener("click", () => savePreference("not_interested"));

// Author profile modal (videos count + videos grid + message/chat request)
async function openAuthorModal(authorId) {
  const [{ data: profile }, { data: posts }, { data: followers }, { data: reqRow }] = await Promise.all([
    supabase.from("profiles").select("id, full_name, username, avatar_url, bio").eq("id", authorId).single(),
    supabase.from("posts").select("id, image_url, caption").eq("user_id", authorId).order("created_at", { ascending: false }),
    supabase.from("follows").select("follower_id").eq("following_id", authorId),
    currentUser && currentUser.id !== authorId
      ? supabase.from("chat_requests").select("*").or(`and(sender_id.eq.${currentUser.id},receiver_id.eq.${authorId}),and(sender_id.eq.${authorId},receiver_id.eq.${currentUser.id})`).maybeSingle()
      : Promise.resolve({ data: null })
  ]);

  const videos = (posts || []).filter((p) => isVideoUrl(p.image_url));
  const isSelf = Boolean(currentUser && currentUser.id === authorId);

  let chatActionHtml = "";
  if (!isSelf) {
    if (!reqRow) {
      chatActionHtml = `<button type="button" class="btn-primary" id="requestChatBtn">مراسلة (إرسال طلب)</button>`;
    } else if (reqRow.status === "pending" && reqRow.sender_id === currentUser?.id) {
      chatActionHtml = `<span class="muted">طلب المراسلة قيد الانتظار...</span>`;
    } else if (reqRow.status === "pending" && reqRow.receiver_id === currentUser?.id) {
      chatActionHtml = `<button type="button" class="btn-primary" id="acceptReqBtn">قبول المراسلة</button>`;
    } else if (reqRow.status === "accepted") {
      chatActionHtml = `<button type="button" class="btn-primary" id="openDirectChatBtn">فتح الدردشة</button>`;
    } else {
      chatActionHtml = `<span class="muted">تم رفض طلب المراسلة</span>`;
    }
  }

  document.getElementById("authorModalTitle").textContent = `@${profile?.username || "مستخدم"}`;
  document.getElementById("authorModalBody").innerHTML = `
    <div class="profile-row">
      <img class="avatar-lg" src="${esc(profile?.avatar_url || "")}" alt="" />
      <div>
        <h3>${esc(profile?.full_name || "مستخدم")}</h3>
        <div class="muted">@${esc(profile?.username || "")} · ${(followers || []).length} متابع · ${videos.length} فيديو</div>
        <p class="muted">${esc(profile?.bio || "")}</p>
        ${chatActionHtml}
      </div>
    </div>
    <h4>فيديوهات الحساب (${videos.length})</h4>
    <div class="profile-grid">
      ${videos.map(renderTile).join("") || `<p class="muted">لا توجد فيديوهات منشورة.</p>`}
    </div>`;

  openModal("authorModal");

  document.getElementById("authorModalBody").querySelectorAll(".grid-tile").forEach((tile) => {
    tile.addEventListener("click", () => { closeModal("authorModal"); openPostDetail(tile.dataset.pid); });
  });

  document.getElementById("requestChatBtn")?.addEventListener("click", async () => {
    if (!(await requireAuth())) return;
    const { error } = await supabase.from("chat_requests").insert({ sender_id: currentUser.id, receiver_id: authorId, status: "pending" });
    if (error) return toast("تعذر إرسال الطلب: " + error.message);
    toast("تم إرسال طلب المراسلة");
    await openAuthorModal(authorId);
  });

  document.getElementById("acceptReqBtn")?.addEventListener("click", async () => {
    const { error } = await supabase.from("chat_requests").update({ status: "accepted", updated_at: new Date().toISOString() }).eq("id", reqRow.id);
    if (error) return toast(error.message);
    closeModal("authorModal");
    await openDirectChat(authorId);
  });

  document.getElementById("openDirectChatBtn")?.addEventListener("click", async () => {
    closeModal("authorModal");
    await openDirectChat(authorId);
  });
}

// Inbox & Chat requests
async function openInboxModal() {
  const { data: reqs } = await supabase
    .from("chat_requests")
    .select("*")
    .or(`sender_id.eq.${currentUser.id},receiver_id.eq.${currentUser.id}`)
    .order("created_at", { ascending: false });

  const partnerIds = (reqs || []).map((r) => (r.sender_id === currentUser.id ? r.receiver_id : r.sender_id));
  const map = await fetchProfilesMap(partnerIds);

  document.getElementById("chatModalTitle").textContent = "الرسائل وطلبات المراسلة";
  document.getElementById("chatModalBody").innerHTML = `
    ${(reqs || []).map((r) => {
      const otherId = r.sender_id === currentUser.id ? r.receiver_id : r.sender_id;
      const p = map.get(otherId);
      const isIncomingPending = r.status === "pending" && r.receiver_id === currentUser.id;
      return `
        <div class="req-card">
          <div>
            <strong>@${esc(p?.username || "مستخدم")}</strong>
            <div class="muted">${r.status === "accepted" ? "مقبول" : r.status === "rejected" ? "مرفوض" : "قيد الانتظار"}</div>
          </div>
          <div class="owner-actions">
            ${isIncomingPending ? `<button class="btn-primary" data-accept="${r.id}">قبول</button><button class="btn-ghost" data-reject="${r.id}">رفض</button>` : ""}
            ${r.status === "accepted" ? `<button class="btn-outline" data-chat="${otherId}">دردشة</button>` : ""}
          </div>
        </div>`;
    }).join("") || `<p class="muted">لا توجد طلبات أو محادثات بعد.</p>`}`;

  openModal("chatModal");

  document.querySelectorAll("[data-accept]").forEach((b) => b.addEventListener("click", async () => {
    await supabase.from("chat_requests").update({ status: "accepted" }).eq("id", b.dataset.accept);
    await openInboxModal();
  }));
  document.querySelectorAll("[data-reject]").forEach((b) => b.addEventListener("click", async () => {
    await supabase.from("chat_requests").update({ status: "rejected" }).eq("id", b.dataset.reject);
    await openInboxModal();
  }));
  document.querySelectorAll("[data-chat]").forEach((b) => b.addEventListener("click", () => openDirectChat(b.dataset.chat)));
}

async function openDirectChat(partnerId) {
  activeChatPartnerId = partnerId;
  const profileMap = await fetchProfilesMap([partnerId]);
  const partner = profileMap.get(partnerId);
  const { data: msgs } = await supabase
    .from("messages")
    .select("*")
    .or(`and(sender_id.eq.${currentUser.id},receiver_id.eq.${partnerId}),and(sender_id.eq.${partnerId},receiver_id.eq.${currentUser.id})`)
    .order("created_at", { ascending: true });

  document.getElementById("chatModalTitle").textContent = `دردشة @${partner?.username || "مستخدم"}`;
  document.getElementById("chatModalBody").innerHTML = `
    <div class="chat-box" id="chatBox">
      ${(msgs || []).map((m) => `<div class="msg-bubble ${m.sender_id === currentUser.id ? "msg-mine" : "msg-other"}">${esc(m.body)}</div>`).join("") || `<p class="muted">ابدأ المحادثة الآن.</p>`}
    </div>
    <form id="directChatForm" class="comment-form">
      <input id="directChatInput" type="text" placeholder="اكتب رسالتك..." required />
      <button type="submit" class="btn-primary">إرسال</button>
    </form>`;

  openModal("chatModal");

  document.getElementById("directChatForm").onsubmit = async (e) => {
    e.preventDefault();
    const input = document.getElementById("directChatInput");
    const body = input.value.trim();
    if (!body) return;
    const { error } = await supabase.from("messages").insert({ sender_id: currentUser.id, receiver_id: partnerId, body });
    if (error) return toast("تعذر الإرسال (تأكد من قبول الطلب): " + error.message);
    input.value = "";
    await openDirectChat(partnerId);
  };
}

// Comments
async function openCommentsModal(postId) {
  activeCommentsPostId = postId;
  const box = document.getElementById("commentsList");
  const { data, error } = await supabase.from("comments").select("id, user_id, body, created_at").eq("post_id", postId).order("created_at", { ascending: true });
  if (error) { box.innerHTML = `<p class="muted">تعذر تحميل التعليقات: ${esc(error.message)}</p>`; openModal("commentsModal"); return; }
  const profileMap = await fetchProfilesMap((data || []).map((c) => c.user_id));
  box.innerHTML = (data || []).map((c) => `<div class="comment-item"><strong>@${esc(profileMap.get(c.user_id)?.username || "مستخدم")}</strong>: ${esc(c.body)}</div>`).join("") || `<p class="muted">لا توجد تعليقات بعد.</p>`;
  openModal("commentsModal");
}

document.getElementById("commentForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeCommentsPostId || !(await requireAuth())) return;
  const input = document.getElementById("commentInput");
  const body = input.value.trim();
  if (!body) return;
  const { error } = await supabase.from("comments").insert({ post_id: activeCommentsPostId, user_id: currentUser.id, body });
  if (error) return toast("تعذر إضافة التعليق: " + error.message);
  input.value = "";
  await openCommentsModal(activeCommentsPostId);
  await loadFeed();
});

// Explore & Profile
async function loadExplore() {
  const grid = document.getElementById("exploreGrid");
  if (!grid) return;
  const { data: posts } = await supabase.from("posts").select("id, image_url, caption").not("image_url", "is", null).order("created_at", { ascending: false }).limit(60);
  grid.innerHTML = (posts || []).map(renderTile).join("") || `<p class="muted">لا توجد وسائط.</p>`;
  grid.querySelectorAll(".grid-tile").forEach((t) => t.addEventListener("click", () => openPostDetail(t.dataset.pid)));
}

async function loadProfile() {
  const header = document.getElementById("profileHeader");
  const grid = document.getElementById("profileGrid");
  if (!header || !grid) return;
  if (!currentUser) {
    header.innerHTML = `<p class="muted">سجّل الدخول لعرض ملفك الشخصي.</p><button type="button" class="btn-primary" id="profileLoginBtn">تسجيل الدخول</button>`;
    document.getElementById("profileLoginBtn")?.addEventListener("click", () => openModal("authModal"));
    grid.innerHTML = "";
    return;
  }

  const [{ data: profile }, { data: myPosts }, { data: savedRows }, { data: repostRows }, { data: followersRows }] = await Promise.all([
    supabase.from("profiles").select("full_name, username, bio, avatar_url").eq("id", currentUser.id).single(),
    supabase.from("posts").select("id, image_url, caption").eq("user_id", currentUser.id).order("created_at", { ascending: false }),
    supabase.from("saved_posts").select("posts(id, image_url, caption)").eq("user_id", currentUser.id),
    supabase.from("reposts").select("posts(id, image_url, caption)").eq("user_id", currentUser.id),
    supabase.from("follows").select("follower_id").eq("following_id", currentUser.id)
  ]);

  const videosCount = (myPosts || []).filter((p) => isVideoUrl(p.image_url)).length;
  header.innerHTML = `
    <div class="profile-row">
      <img class="avatar-lg" src="${esc(profile?.avatar_url || "")}" alt="" />
      <div>
        <h3>${esc(profile?.full_name || "مستخدم")}</h3>
        <div class="muted">@${esc(profile?.username || "")} · ${(followersRows || []).length} متابع · ${videosCount} فيديو</div>
        <p class="muted">${esc(profile?.bio || "")}</p>
        <button type="button" class="btn-outline" id="editProfileBtn">تعديل الملف</button>
      </div>
    </div>`;

  document.getElementById("editProfileBtn")?.addEventListener("click", () => {
    document.getElementById("editName").value = profile?.full_name || "";
    document.getElementById("editUsername").value = profile?.username || "";
    document.getElementById("editBio").value = profile?.bio || "";
    openModal("profileModal");
  });

  let items = myPosts || [];
  if (currentProfileSub === "saved") items = (savedRows || []).map((r) => r.posts).filter(Boolean);
  if (currentProfileSub === "reposts") items = (repostRows || []).map((r) => r.posts).filter(Boolean);
  grid.innerHTML = items.map(renderTile).join("") || `<p class="muted">لا توجد عناصر هنا بعد.</p>`;
  grid.querySelectorAll(".grid-tile").forEach((t) => t.addEventListener("click", () => openPostDetail(t.dataset.pid)));
}

document.getElementById("profileForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!(await requireAuth())) return;
  const full_name = document.getElementById("editName").value.trim();
  const username = document.getElementById("editUsername").value.trim();
  const bio = document.getElementById("editBio").value.trim();
  const { error } = await supabase.from("profiles").update({ full_name, username, bio }).eq("id", currentUser.id);
  if (error) return toast("تعذر حفظ التغييرات: " + error.message);
  closeModal("profileModal");
  toast("تم تحديث الملف الشخصي");
  await loadProfile();
});

async function openPostDetail(postId) {
  const { data: post } = await supabase.from("posts").select("id, user_id, caption, image_url, created_at").eq("id", postId).single();
  if (!post) return toast("المنشور غير متاح");
  const profileMap = await fetchProfilesMap([post.user_id]);
  const author = profileMap.get(post.user_id);
  const isOwner = Boolean(currentUser && post.user_id === currentUser.id);
  document.getElementById("postModalTitle").textContent = `@${author?.username || "منشور"}`;
  document.getElementById("postModalBody").innerHTML = `
    <div class="post-head">
      <strong>@${esc(author?.username || "مستخدم")}</strong>
      ${isOwner ? `<div class="owner-actions"><button type="button" class="btn-outline" id="modalEditBtn">تعديل</button><button type="button" class="btn-ghost" id="modalDeleteBtn">حذف</button></div>` : ""}
    </div>
    ${post.image_url ? (isVideoUrl(post.image_url) ? `<video class="post-media" src="${esc(post.image_url)}" controls playsinline></video>` : `<img class="post-media" src="${esc(post.image_url)}" alt="" />`) : ""}
    <p>${esc(post.caption || "")}</p>`;
  openModal("postModal");
  if (isOwner) {
    document.getElementById("modalEditBtn").onclick = () => { editingPostId = post.id; document.getElementById("editPostCaption").value = post.caption || ""; openModal("editPostModal"); };
    document.getElementById("modalDeleteBtn").onclick = async () => {
      await supabase.from("posts").delete().eq("id", post.id).eq("user_id", currentUser.id);
      closeModal("postModal");
      toast("تم حذف المنشور");
      await loadFeed();
      await loadProfile();
    };
  }
}

document.getElementById("editPostForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!editingPostId || !(await requireAuth())) return;
  const caption = document.getElementById("editPostCaption").value.trim();
  await supabase.from("posts").update({ caption }).eq("id", editingPostId).eq("user_id", currentUser.id);
  closeModal("editPostModal");
  toast("تم تحديث المنشور");
  await loadFeed();
  await loadProfile();
});

async function initApp() {
  const { data: { session } } = await supabase.auth.getSession();
  currentUser = session?.user || null;
  updateAuthUI();
  await loadFavoriteTags();
  await loadFeed();
  if (!currentUser) openModal("authModal");
}

supabase.auth.onAuthStateChange(async (_event, session) => {
  currentUser = session?.user || null;
  updateAuthUI();
  await loadFavoriteTags();
  await loadFeed();
});

initApp();

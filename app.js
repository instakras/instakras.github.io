import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

window.addEventListener("error", (e) => {
  console.error("JS Error:", e.message, e.filename, e.lineno);
});
window.addEventListener("unhandledrejection", (e) => {
  console.error("Promise Error:", e.reason);
});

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

function renderMedia(url, className = "post-media", extraAttrs = "") {
  if (!url) return "";
  if (isVideoUrl(url)) {
    return `<video class="${className}" src="${esc(url)}" controls playsinline preload="metadata" ${extraAttrs}></video>`;
  }
  return `<img class="${className}" src="${esc(url)}" alt="" loading="lazy" ${extraAttrs} />`;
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
  toast._timer = setTimeout(() => {
    el.classList.add("hidden");
  }, 2600);
}

function openModal(id) {
  document.getElementById(id)?.classList.remove("hidden");
}

function closeModal(id) {
  document.getElementById(id)?.classList.add("hidden");
}

function updateAuthUI() {
  const openAuthBtn = document.getElementById("openAuthBtn");
  const logoutBtn = document.getElementById("logoutBtn");
  openAuthBtn?.classList.toggle("hidden", Boolean(currentUser));
  logoutBtn?.classList.toggle("hidden", !currentUser);
}

function requireAuth() {
  if (currentUser) return true;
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
  const { data } = await supabase
    .from("profiles")
    .select("id, full_name, username, avatar_url")
    .in("id", ids);
  return new Map((data || []).map((p) => [p.id, p]));
}

// Close buttons & backdrop click
document.querySelectorAll("[data-close]").forEach((btn) => {
  btn.addEventListener("click", () => closeModal(btn.dataset.close));
});

document.querySelectorAll(".modal").forEach((modal) => {
  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.classList.add("hidden");
  });
});

// Bottom navigation
document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const targetTab = btn.dataset.tab;
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".tab-panel").forEach((panel) => {
      panel.classList.toggle("hidden", panel.id !== targetTab);
      panel.classList.toggle("active", panel.id === targetTab);
    });

    if (targetTab === "tab-feed") await loadFeed();
    if (targetTab === "tab-explore") await loadExplore();
    if (targetTab === "tab-profile") await loadProfile();
  });
});

// Topbar actions
document.getElementById("openCreateBtn")?.addEventListener("click", () => {
  if (!requireAuth()) return;
  openModal("createModal");
});

document.getElementById("openAuthBtn")?.addEventListener("click", () => {
  openModal("authModal");
});

document.getElementById("logoutBtn")?.addEventListener("click", async () => {
  await supabase.auth.signOut();
  currentUser = null;
  updateAuthUI();
  toast("تم تسجيل الخروج");
  await initApp();
});

// Auth form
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
  if (!email || password.length < 6) {
    return toast("أدخل بريداً صحيحاً وكلمة مرور 6 أحرف على الأقل");
  }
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

// Feed chips
document.querySelectorAll(".chip[data-feed]").forEach((chip) => {
  chip.addEventListener("click", async () => {
    document.querySelectorAll(".chip[data-feed]").forEach((c) => c.classList.toggle("active", c === chip));
    currentFeedMode = chip.dataset.feed;
    if (currentFeedMode === "interests" && currentUser) await loadFavoriteTags();
    await loadFeed();
  });
});

// Profile sub-tabs
document.querySelectorAll(".tab-sub").forEach((btn) => {
  btn.addEventListener("click", async () => {
    document.querySelectorAll(".tab-sub").forEach((b) => b.classList.toggle("active", b === btn));
    currentProfileSub = btn.dataset.sub;
    await loadProfile();
  });
});

// Favorite hashtags
async function loadFavoriteTags() {
  if (!currentUser) {
    favoriteTags = [];
    renderFavoriteTags();
    return;
  }
  const { data, error } = await supabase
    .from("favorite_hashtags")
    .select("tag")
    .eq("user_id", currentUser.id)
    .order("created_at", { ascending: false });
  if (error) return console.error(error);
  favoriteTags = (data || []).map((r) => r.tag);
  renderFavoriteTags();
}

function renderFavoriteTags() {
  const box = document.getElementById("favoriteTagsList");
  if (!box) return;
  if (!favoriteTags.length) {
    box.innerHTML = `<span class="muted">أضف هاشتاغات لتخصيص منشوراتك.</span>`;
    return;
  }
  box.innerHTML = favoriteTags
    .map(
      (tag) =>
        `<button type="button" class="tag-pill ${activeTagFilter === tag ? "active" : ""}" data-tag="${esc(tag)}">${esc(tag)} ✕</button>`
    )
    .join("");

  box.querySelectorAll(".tag-pill").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const tag = btn.dataset.tag;
      if (!requireAuth()) return;
      if (activeTagFilter === tag) {
        activeTagFilter = null;
        renderFavoriteTags();
        await loadFeed();
        return;
      }
      const { error } = await supabase
        .from("favorite_hashtags")
        .delete()
        .eq("user_id", currentUser.id)
        .eq("tag", tag);
      if (error) return toast("تعذر إزالة الهاشتاغ");
      activeTagFilter = null;
      toast("تمت إزالة الهاشتاغ");
      await loadFavoriteTags();
      await loadFeed();
    });
  });
}

document.getElementById("addHashtagForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!requireAuth()) return;
  const input = document.getElementById("hashtagInput");
  let tag = (input?.value || "").trim().toLowerCase();
  if (!tag) return;
  if (!tag.startsWith("#")) tag = "#" + tag;
  const { error } = await supabase
    .from("favorite_hashtags")
    .upsert({ user_id: currentUser.id, tag }, { onConflict: "user_id,tag" });
  if (error) return toast("تعذر حفظ الهاشتاغ: " + error.message);
  input.value = "";
  activeTagFilter = tag;
  toast("تم حفظ الهاشتاغ");
  await loadFavoriteTags();
  await loadFeed();
});

// Create post (image or video)
document.getElementById("createPostForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');

  const { data: { session } } = await supabase.auth.getSession();
  currentUser = session?.user || null;
  updateAuthUI();
  if (!requireAuth()) return;

  const file = document.getElementById("postFileInput").files[0];
  let imageUrl = document.getElementById("postImageUrl").value.trim() || null;
  const caption = document.getElementById("postCaption").value.trim();

  if (!file && !imageUrl && !caption) return toast("أضف صورة أو فيديو أو وصفاً للنشر");

  try {
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "جاري الرفع والنشر...";
    }

    if (file) {
      const isVid = file.type.startsWith("video/");
      const defaultExt = isVid ? "mp4" : "jpg";
      const ext = (file.name.split(".").pop() || defaultExt).toLowerCase().replace(/[^a-z0-9]/g, "") || defaultExt;
      const path = `${currentUser.id}/${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("posts-media")
        .upload(path, file, { contentType: file.type || (isVid ? "video/mp4" : "image/jpeg"), upsert: false });

      if (upErr) return toast("فشل رفع الملف: " + upErr.message);

      const { data: pub } = supabase.storage.from("posts-media").getPublicUrl(path);
      imageUrl = pub.publicUrl;
    }

    const { error } = await supabase.from("posts").insert({
      user_id: currentUser.id,
      caption,
      image_url: imageUrl
    });

    if (error) return toast("فشل النشر: " + error.message);

    e.target.reset();
    closeModal("createModal");
    toast("تم نشر المنشور");
    await loadFeed();
    await loadProfile();
  } catch (err) {
    toast("خطأ غير متوقع: " + (err?.message || err));
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = "نشر";
    }
  }
});

// Load feed
async function loadFeed() {
  document.getElementById("interestsBar")?.classList.toggle("hidden", currentFeedMode !== "interests");
  const list = document.getElementById("feedList");
  if (!list) return;

  const { data: posts, error } = await supabase
    .from("posts")
    .select("id, user_id, caption, image_url, created_at")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    list.innerHTML = `<p class="muted">تعذر تحميل المنشورات: ${esc(error.message)}</p>`;
    return;
  }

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
  if (!filtered.length) {
    list.innerHTML = `<p class="muted">لا توجد منشورات مطابقة حالياً.</p>`;
    return;
  }

  const postIds = filtered.map((p) => p.id);
  const [profileMap, { data: likes }, { data: comments }, { data: saved }] = await Promise.all([
    fetchProfilesMap(filtered.map((p) => p.user_id)),
    supabase.from("likes").select("post_id, user_id").in("post_id", postIds),
    supabase.from("comments").select("post_id").in("post_id", postIds),
    currentUser
      ? supabase.from("saved_posts").select("post_id").eq("user_id", currentUser.id).in("post_id", postIds)
      : Promise.resolve({ data: [] })
  ]);

  const likeMap = new Map();
  const likedByMe = new Set();
  (likes || []).forEach((l) => {
    likeMap.set(l.post_id, (likeMap.get(l.post_id) || 0) + 1);
    if (currentUser && l.user_id === currentUser.id) likedByMe.add(l.post_id);
  });

  const commentMap = new Map();
  (comments || []).forEach((c) => commentMap.set(c.post_id, (commentMap.get(c.post_id) || 0) + 1));
  const savedSet = new Set((saved || []).map((s) => s.post_id));

  list.innerHTML = filtered
    .map((p) => {
      const author = profileMap.get(p.user_id);
      const authorName = author?.full_name || "مستخدم";
      const username = author?.username || "user";
      return `
        <article class="post-card" data-pid="${esc(p.id)}">
          <div class="post-head">
            <div class="post-author">
              <img class="avatar-sm" src="${esc(author?.avatar_url || "")}" alt="" />
              <div>
                <div style="font-weight:700;">${esc(authorName)}</div>
                <div class="muted">@${esc(username)}</div>
              </div>
            </div>
          </div>
          ${renderMedia(p.image_url, "post-media", `data-pid="${esc(p.id)}"`)}
          <div class="post-actions">
            <div class="post-actions-left">
              <button type="button" class="action-btn like-btn ${likedByMe.has(p.id) ? "liked" : ""}" data-pid="${esc(p.id)}">♥ ${likeMap.get(p.id) || 0}</button>
              <button type="button" class="action-btn comment-btn" data-pid="${esc(p.id)}">💬 ${commentMap.get(p.id) || 0}</button>
              <button type="button" class="action-btn open-post-trigger" data-pid="${esc(p.id)}">فتح</button>
            </div>
            <button type="button" class="action-btn save-btn ${savedSet.has(p.id) ? "saved" : ""}" data-pid="${esc(p.id)}">${savedSet.has(p.id) ? "محفوظ" : "حفظ"}</button>
          </div>
          <p class="caption open-post-trigger" data-pid="${esc(p.id)}"><strong>@${esc(username)}</strong> ${esc(p.caption || "")}</p>
        </article>`;
    })
    .join("");

  list.querySelectorAll(".open-post-trigger").forEach((el) => el.addEventListener("click", () => openPostDetail(el.dataset.pid)));
  list.querySelectorAll(".like-btn").forEach((btn) =>
    btn.addEventListener("click", async () => {
      if (!requireAuth()) return;
      const pid = btn.dataset.pid;
      if (likedByMe.has(pid)) await supabase.from("likes").delete().eq("post_id", pid).eq("user_id", currentUser.id);
      else await supabase.from("likes").insert({ post_id: pid, user_id: currentUser.id });
      await loadFeed();
    })
  );
  list.querySelectorAll(".save-btn").forEach((btn) =>
    btn.addEventListener("click", async () => {
      if (!requireAuth()) return;
      const pid = btn.dataset.pid;
      if (savedSet.has(pid)) await supabase.from("saved_posts").delete().eq("post_id", pid).eq("user_id", currentUser.id);
      else await supabase.from("saved_posts").insert({ post_id: pid, user_id: currentUser.id });
      await loadFeed();
      await loadProfile();
    })
  );
  list.querySelectorAll(".comment-btn").forEach((btn) => btn.addEventListener("click", () => openCommentsModal(btn.dataset.pid)));
}

// Comments modal
async function openCommentsModal(postId) {
  activeCommentsPostId = postId;
  const box = document.getElementById("commentsList");
  const { data } = await supabase
    .from("comments")
    .select("id, user_id, body, created_at")
    .eq("post_id", postId)
    .order("created_at", { ascending: true });

  const profileMap = await fetchProfilesMap((data || []).map((c) => c.user_id));
  box.innerHTML =
    (data || [])
      .map((c) => {
        const pr = profileMap.get(c.user_id);
        return `<div class="comment-item"><strong>@${esc(pr?.username || pr?.full_name || "مستخدم")}</strong>: ${esc(c.body)}</div>`;
      })
      .join("") || `<p class="muted">لا توجد تعليقات بعد.</p>`;
  openModal("commentsModal");
}

document.getElementById("commentForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeCommentsPostId || !requireAuth()) return;
  const input = document.getElementById("commentInput");
  const body = input.value.trim();
  if (!body) return;
  const { error } = await supabase.from("comments").insert({ post_id: activeCommentsPostId, user_id: currentUser.id, body });
  if (error) return toast(error.message);
  input.value = "";
  await openCommentsModal(activeCommentsPostId);
  await loadFeed();
});

// Explore grid
async function loadExplore() {
  const grid = document.getElementById("exploreGrid");
  if (!grid) return;
  const { data: posts } = await supabase
    .from("posts")
    .select("id, image_url, caption")
    .not("image_url", "is", null)
    .order("created_at", { ascending: false })
    .limit(60);

  grid.innerHTML = (posts || []).map(renderTile).join("") || `<p class="muted">لا توجد وسائط في استكشاف.</p>`;
  grid.querySelectorAll(".grid-tile").forEach((tile) => tile.addEventListener("click", () => openPostDetail(tile.dataset.pid)));
}

// Profile tab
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

  const [{ data: profile }, { data: myPosts }, { data: savedRows }] = await Promise.all([
    supabase.from("profiles").select("full_name, username, bio, avatar_url").eq("id", currentUser.id).single(),
    supabase.from("posts").select("id, image_url, caption").eq("user_id", currentUser.id).order("created_at", { ascending: false }),
    supabase.from("saved_posts").select("posts(id, image_url, caption)").eq("user_id", currentUser.id)
  ]);

  header.innerHTML = `
    <div class="profile-row">
      <img class="avatar-lg" src="${esc(profile?.avatar_url || "")}" alt="" />
      <div>
        <h3>${esc(profile?.full_name || "مستخدم")}</h3>
        <div class="muted">@${esc(profile?.username || "")}</div>
        <p class="caption">${esc(profile?.bio || "")}</p>
        <button type="button" class="btn-outline" id="editProfileBtn">تعديل الملف</button>
      </div>
    </div>`;

  document.getElementById("editProfileBtn")?.addEventListener("click", () => {
    document.getElementById("editName").value = profile?.full_name || "";
    document.getElementById("editUsername").value = profile?.username || "";
    document.getElementById("editBio").value = profile?.bio || "";
    openModal("profileModal");
  });

  const items = currentProfileSub === "saved" ? (savedRows || []).map((r) => r.posts).filter(Boolean) : myPosts || [];
  grid.innerHTML = items.map(renderTile).join("") || `<p class="muted">لا توجد عناصر هنا بعد.</p>`;
  grid.querySelectorAll(".grid-tile").forEach((tile) => tile.addEventListener("click", () => openPostDetail(tile.dataset.pid)));
}

document.getElementById("profileForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!requireAuth()) return;
  const full_name = document.getElementById("editName").value.trim();
  const username = document.getElementById("editUsername").value.trim();
  const bio = document.getElementById("editBio").value.trim();
  const { error } = await supabase.from("profiles").update({ full_name, username, bio }).eq("id", currentUser.id);
  if (error) return toast("تعذر حفظ التغييرات: " + error.message);
  closeModal("profileModal");
  toast("تم تحديث الملف الشخصي");
  await loadProfile();
});

// Post detail modal
async function openPostDetail(postId) {
  const [{ data: post }, { data: likes }, { data: comments }] = await Promise.all([
    supabase.from("posts").select("id, user_id, caption, image_url, created_at").eq("id", postId).single(),
    supabase.from("likes").select("user_id").eq("post_id", postId),
    supabase.from("comments").select("id, user_id, body, created_at").eq("post_id", postId).order("created_at", { ascending: true })
  ]);
  if (!post) return toast("المنشور غير متاح");

  const profileMap = await fetchProfilesMap([post.user_id, ...(comments || []).map((c) => c.user_id)]);
  const author = profileMap.get(post.user_id);
  const isOwner = Boolean(currentUser && post.user_id === currentUser.id);
  const isLiked = Boolean(currentUser && (likes || []).some((l) => l.user_id === currentUser.id));
  const shareUrl = `${SITE_URL}/?post=${post.id}`;
  const ext = isVideoUrl(post.image_url) ? "mp4" : "jpg";

  document.getElementById("postModalTitle").textContent = `@${author?.username || "منشور"}`;
  document.getElementById("postModalBody").innerHTML = `
    <div class="post-head" style="padding:0 0 10px;">
      <div class="post-author">
        <img class="avatar-sm" src="${esc(author?.avatar_url || "")}" alt="" />
        <div>
          <div style="font-weight:700;">${esc(author?.full_name || "مستخدم")}</div>
          <div class="muted">@${esc(author?.username || "")}</div>
        </div>
      </div>
      ${
        isOwner
          ? `<div class="owner-actions"><button type="button" class="btn-outline" id="modalEditBtn">تعديل</button><button type="button" class="btn-ghost" id="modalDeleteBtn">حذف</button></div>`
          : ""
      }
    </div>
    ${renderMedia(post.image_url, "post-media", 'style="border-radius:12px;"')}
    <div class="post-actions" style="padding:10px 0 4px;">
      <div class="post-actions-left">
        <button type="button" class="action-btn ${isLiked ? "liked" : ""}" id="modalLikeBtn">♥ ${(likes || []).length}</button>
        <button type="button" class="action-btn" id="modalShareBtn">↗ مشاركة</button>
        ${post.image_url ? `<a class="btn-ghost" href="${esc(post.image_url)}" download="instakras-${post.id}.${ext}" target="_blank" rel="noopener">⬇ تنزيل</a>` : ""}
      </div>
    </div>
    <p class="caption"><strong>@${esc(author?.username || "")}</strong> ${esc(post.caption || "")}</p>
    <div class="modal-comments">
      <div class="comments-list">
        ${
          (comments || [])
            .map((c) => {
              const pr = profileMap.get(c.user_id);
              return `<div class="comment-item"><strong>@${esc(pr?.username || pr?.full_name || "مستخدم")}</strong>: ${esc(c.body)}</div>`;
            })
            .join("") || `<p class="muted">لا توجد تعليقات بعد.</p>`
        }
      </div>
      <form id="modalCommentForm" class="comment-form">
        <input id="modalCommentInput" type="text" placeholder="أضف تعليقاً..." required />
        <button class="btn-primary" type="submit">إرسال</button>
      </form>
    </div>`;

  openModal("postModal");

  document.getElementById("modalLikeBtn").onclick = async () => {
    if (!requireAuth()) return;
    if (isLiked) await supabase.from("likes").delete().eq("post_id", post.id).eq("user_id", currentUser.id);
    else await supabase.from("likes").insert({ post_id: post.id, user_id: currentUser.id });
    await openPostDetail(post.id);
    await loadFeed();
  };

  document.getElementById("modalShareBtn").onclick = async () => {
    if (navigator.share) await navigator.share({ title: "INSTAKRAS", text: post.caption || "", url: shareUrl }).catch(() => {});
    else {
      await navigator.clipboard?.writeText(shareUrl);
      toast("تم نسخ رابط المنشور");
    }
  };

  if (isOwner) {
    document.getElementById("modalEditBtn").onclick = () => {
      editingPostId = post.id;
      document.getElementById("editPostCaption").value = post.caption || "";
      openModal("editPostModal");
    };
    document.getElementById("modalDeleteBtn").onclick = async () => {
      const { error } = await supabase.from("posts").delete().eq("id", post.id).eq("user_id", currentUser.id);
      if (error) return toast("تعذر الحذف: " + error.message);
      closeModal("postModal");
      toast("تم حذف المنشور");
      await loadFeed();
      await loadProfile();
    };
  }

  document.getElementById("modalCommentForm").onsubmit = async (e) => {
    e.preventDefault();
    if (!requireAuth()) return;
    const body = document.getElementById("modalCommentInput").value.trim();
    if (!body) return;
    const { error } = await supabase.from("comments").insert({ post_id: post.id, user_id: currentUser.id, body });
    if (error) return toast(error.message);
    await openPostDetail(post.id);
    await loadFeed();
  };
}

document.getElementById("editPostForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!editingPostId || !requireAuth()) return;
  const caption = document.getElementById("editPostCaption").value.trim();
  const { error } = await supabase.from("posts").update({ caption }).eq("id", editingPostId).eq("user_id", currentUser.id);
  if (error) return toast("تعذر التعديل: " + error.message);
  closeModal("editPostModal");
  toast("تم تحديث المنشور");
  await openPostDetail(editingPostId);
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

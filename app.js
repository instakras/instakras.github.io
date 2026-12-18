import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const SUPABASE_URL = "https://ucdadyhxdvlhnujzmzpv.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_AaxMyLmOJRllADop06GUBw_zHZBQvb1";
const SITE_URL = "https://instakras.github.io";

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentUser = null;
let currentFeedMode = "all";
let currentProfileTab = "posts";
let activeCommentPostId = null;

// Elements
const authScreen = document.getElementById("authScreen");
const appShell = document.getElementById("appShell");
const authStatus = document.getElementById("authStatus");
const toastEl = document.getElementById("toast");

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  clearTimeout(toastEl._t);
  toastEl._t = setTimeout(() => toastEl.classList.add("hidden"), 2600);
}

function esc(s) {
  return String(s || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function openModal(id) { document.getElementById(id).classList.remove("hidden"); }
function closeModal(id) { document.getElementById(id).classList.add("hidden"); }

document.querySelectorAll("[data-close]").forEach((btn) => {
  btn.addEventListener("click", () => closeModal(btn.dataset.close));
});

// Auth
document.getElementById("loginGoogleBtn").addEventListener("click", async () => {
  authStatus.textContent = "جاري التحويل إلى Google...";
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: SITE_URL }
  });
  if (error) authStatus.textContent = error.message;
});

document.getElementById("logoutBtn").addEventListener("click", async () => {
  await supabase.auth.signOut();
});

// Navigation
document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");

    if (btn.dataset.tab === "feed") await loadFeed();
    if (btn.dataset.tab === "explore") await loadExplore();
    if (btn.dataset.tab === "profile") await loadProfile();
  });
});

// Feed switcher
document.querySelectorAll(".chip").forEach((chip) => {
  chip.addEventListener("click", async () => {
    document.querySelectorAll(".chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    currentFeedMode = chip.dataset.feed;
    await loadFeed();
  });
});

document.getElementById("createPostForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');

  const { data: { session } } = await supabase.auth.getSession();
  currentUser = session?.user || null;
  if (!currentUser) {
    toast("انتهت الجلسة، أعد تسجيل الدخول");
    return;
  }

  const file = document.getElementById("postFileInput").files[0];
  let imageUrl = document.getElementById("postImageUrl").value.trim() || null;
  const caption = document.getElementById("postCaption").value.trim();

  if (!file && !imageUrl && !caption) {
    toast("أضف صورة أو وصفاً للنشر");
    return;
  }

  try {
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "جاري النشر...";
    }

    if (file) {
      const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
      const path = `${currentUser.id}/${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("posts-media")
        .upload(path, file, { contentType: file.type || "image/jpeg", upsert: false });

      if (upErr) {
        toast("فشل رفع الصورة: " + upErr.message);
        return;
      }

      const { data: pub } = supabase.storage.from("posts-media").getPublicUrl(path);
      imageUrl = pub.publicUrl;
    }

    const { error } = await supabase.from("posts").insert({
      user_id: currentUser.id,
      caption,
      image_url: imageUrl
    });

    if (error) {
      toast("فشل النشر: " + error.message);
      return;
    }

    e.target.reset();
    closeModal("createModal");
    toast("تم نشر المنشور");
    await loadFeed();
  } catch (err) {
    toast("خطأ غير متوقع: " + (err?.message || err));
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = "نشر";
    }
  }
});

  e.target.reset();
  closeModal("createModal");
  toast("تم نشر المنشور");
  await loadFeed();
});

async function loadFeed() {
  const [{ data: posts }, { data: likes }, { data: saved }, { data: follows }, { data: comments }] =
    await Promise.all([
      supabase.from("posts").select("id, user_id, caption, image_url, created_at, profiles(full_name, username, avatar_url)").order("created_at", { ascending: false }).limit(30),
      supabase.from("likes").select("post_id, user_id"),
      supabase.from("saved_posts").select("post_id").eq("user_id", currentUser.id),
      supabase.from("follows").select("following_id").eq("follower_id", currentUser.id),
      supabase.from("comments").select("post_id")
    ]);

  const followingSet = new Set((follows || []).map((f) => f.following_id));
  const savedSet = new Set((saved || []).map((s) => s.post_id));

  let filtered = posts || [];
  if (currentFeedMode === "following") {
    filtered = filtered.filter((p) => followingSet.has(p.user_id) || p.user_id === currentUser.id);
  }

  const feedList = document.getElementById("feedList");
  if (!filtered.length) {
    feedList.innerHTML = `<p class="muted">لا توجد منشورات بعد.</p>`;
    return;
  }

  feedList.innerHTML = filtered.map((p) => {
    const postLikes = (likes || []).filter((l) => l.post_id === p.id);
    const isLiked = postLikes.some((l) => l.user_id === currentUser.id);
    const isSaved = savedSet.has(p.id);
    const isFollowing = followingSet.has(p.user_id);
    const commentCount = (comments || []).filter((c) => c.post_id === p.id).length;

    return `
      <article class="post-card" data-post-id="${p.id}">
        <div class="post-head">
          <div class="post-author">
            <img class="avatar-sm" src="${esc(p.profiles?.avatar_url || "")}" alt="" />
            <div>
              <div style="font-weight:700;">${esc(p.profiles?.full_name || "مستخدم")}</div>
              <div class="muted">@${esc(p.profiles?.username || "")}</div>
            </div>
          </div>
          ${p.user_id !== currentUser.id ? `
            <button class="btn-outline follow-btn" data-uid="${p.user_id}">
              ${isFollowing ? "يتابِع" : "متابعة"}
            </button>
          ` : `
            <button class="btn-ghost del-post-btn" data-pid="${p.id}">حذف</button>
          `}
        </div>
        ${p.image_url ? `<img class="post-media" src="${esc(p.image_url)}" alt="" />` : ""}
        <div class="post-actions">
          <div class="post-actions-left">
            <button class="action-btn like-btn ${isLiked ? "liked" : ""}" data-pid="${p.id}">♥</button>
            <button class="action-btn comment-btn" data-pid="${p.id}">💬</button>
          </div>
          <button class="action-btn save-btn ${isSaved ? "saved" : ""}" data-pid="${p.id}">★</button>
        </div>
        <div class="post-body">
          <div class="likes-count">${postLikes.length} إعجاب</div>
          <div class="caption"><strong>${esc(p.profiles?.username || "")}</strong> ${esc(p.caption)}</div>
          <button class="comment-link comment-btn" data-pid="${p.id}">عرض التعليقات (${commentCount})</button>
        </div>
      </article>
    `;
  }).join("");

  bindPostEvents();
}

function bindPostEvents() {
  document.querySelectorAll(".like-btn").forEach((b) => {
    b.onclick = async () => {
      const pid = b.dataset.pid;
      const { data: existing } = await supabase.from("likes").select("post_id").eq("post_id", pid).eq("user_id", currentUser.id).maybeSingle();
      if (existing) {
        await supabase.from("likes").delete().eq("post_id", pid).eq("user_id", currentUser.id);
      } else {
        await supabase.from("likes").insert({ post_id: pid, user_id: currentUser.id });
      }
      await loadFeed();
    };
  });

  document.querySelectorAll(".save-btn").forEach((b) => {
    b.onclick = async () => {
      const pid = b.dataset.pid;
      const { data: existing } = await supabase.from("saved_posts").select("post_id").eq("post_id", pid).eq("user_id", currentUser.id).maybeSingle();
      if (existing) {
        await supabase.from("saved_posts").delete().eq("post_id", pid).eq("user_id", currentUser.id);
        toast("أُزيل من المحفوظات");
      } else {
        await supabase.from("saved_posts").insert({ post_id: pid, user_id: currentUser.id });
        toast("تم الحفظ");
      }
      await loadFeed();
    };
  });

  document.querySelectorAll(".follow-btn").forEach((b) => {
    b.onclick = async () => {
      const uid = b.dataset.uid;
      const { data: existing } = await supabase.from("follows").select("following_id").eq("follower_id", currentUser.id).eq("following_id", uid).maybeSingle();
      if (existing) {
        await supabase.from("follows").delete().eq("follower_id", currentUser.id).eq("following_id", uid);
        toast("تم إلغاء المتابعة");
      } else {
        await supabase.from("follows").insert({ follower_id: currentUser.id, following_id: uid });
        toast("تمت المتابعة");
      }
      await loadFeed();
    };
  });

  document.querySelectorAll(".del-post-btn").forEach((b) => {
    b.onclick = async () => {
      await supabase.from("posts").delete().eq("id", b.dataset.pid).eq("user_id", currentUser.id);
      toast("تم حذف المنشور");
      await loadFeed();
    };
  });

  document.querySelectorAll(".comment-btn").forEach((b) => {
    b.onclick = () => openComments(b.dataset.pid);
  });
}

async function openComments(postId) {
  activeCommentPostId = postId;
  openModal("commentsModal");
  const { data } = await supabase
    .from("comments")
    .select("id, body, created_at, profiles(username, full_name)")
    .eq("post_id", postId)
    .order("created_at", { ascending: true });

  document.getElementById("commentsList").innerHTML = (data || []).map((c) => `
    <div class="comment-item">
      <strong>@${esc(c.profiles?.username || c.profiles?.full_name || "مستخدم")}</strong>: ${esc(c.body)}
    </div>
  `).join("") || `<p class="muted">لا توجد تعليقات بعد.</p>`;
}

document.getElementById("commentForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("commentInput");
  const body = input.value.trim();
  if (!body || !activeCommentPostId) return;

  const { error } = await supabase.from("comments").insert({
    post_id: activeCommentPostId,
    user_id: currentUser.id,
    body
  });
  if (error) return toast(error.message);
  input.value = "";
  await openComments(activeCommentPostId);
  await loadFeed();
});

async function loadExplore() {
  const { data } = await supabase.from("posts").select("id, image_url").not("image_url", "is", null).order("created_at", { ascending: false }).limit(36);
  document.getElementById("exploreGrid").innerHTML = (data || []).map((p) => `
    <div class="grid-tile"><img src="${esc(p.image_url)}" alt="" /></div>
  `).join("") || `<p class="muted">لا توجد صور بعد.</p>`;
}

async function loadProfile() {
  const [{ data: profile }, { data: myPosts }, { count: followers }, { count: following }, { data: savedRows }] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", currentUser.id).single(),
    supabase.from("posts").select("id, image_url").eq("user_id", currentUser.id).order("created_at", { ascending: false }),
    supabase.from("follows").select("*", { count: "exact", head: true }).eq("following_id", currentUser.id),
    supabase.from("follows").select("*", { count: "exact", head: true }).eq("follower_id", currentUser.id),
    supabase.from("saved_posts").select("posts(id, image_url)").eq("user_id", currentUser.id)
  ]);

  document.getElementById("profileAvatar").src = profile?.avatar_url || "";
  document.getElementById("profileName").textContent = profile?.full_name || "مستخدم";
  document.getElementById("profileUsername").textContent = `@${profile?.username || ""}`;
  document.getElementById("profileBio").textContent = profile?.bio || "";
  document.getElementById("statPosts").textContent = (myPosts || []).length;
  document.getElementById("statFollowers").textContent = followers || 0;
  document.getElementById("statFollowing").textContent = following || 0;

  const list = currentProfileTab === "posts"
    ? (myPosts || [])
    : (savedRows || []).map((r) => r.posts).filter(Boolean);

  document.getElementById("profileGrid").innerHTML = list.filter((p) => p.image_url).map((p) => `
    <div class="grid-tile"><img src="${esc(p.image_url)}" alt="" /></div>
  `).join("") || `<p class="muted">لا توجد عناصر هنا.</p>`;
}

document.querySelectorAll(".ptab").forEach((t) => {
  t.addEventListener("click", async () => {
    document.querySelectorAll(".ptab").forEach((x) => x.classList.remove("active"));
    t.classList.add("active");
    currentProfileTab = t.dataset.ptab;
    await loadProfile();
  });
});

document.getElementById("editProfileBtn").addEventListener("click", async () => {
  const { data } = await supabase.from("profiles").select("*").eq("id", currentUser.id).single();
  document.getElementById("editName").value = data?.full_name || "";
  document.getElementById("editUsername").value = data?.username || "";
  document.getElementById("editBio").value = data?.bio || "";
  openModal("profileModal");
});

document.getElementById("profileForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { error } = await supabase.from("profiles").update({
    full_name: document.getElementById("editName").value.trim(),
    username: document.getElementById("editUsername").value.trim().toLowerCase(),
    bio: document.getElementById("editBio").value.trim(),
    updated_at: new Date().toISOString()
  }).eq("id", currentUser.id);
  if (error) return toast("تعذر الحفظ: " + error.message);
  closeModal("profileModal");
  toast("تم تحديث الملف الشخصي");
  await loadProfile();
});

async function boot(session) {
  currentUser = session?.user || null;
  if (!currentUser) {
    authScreen.classList.remove("hidden");
    appShell.classList.add("hidden");
    return;
  }
  authScreen.classList.add("hidden");
  appShell.classList.remove("hidden");
  await loadFeed();
}

const { data: { session } } = await supabase.auth.getSession();
await boot(session);
supabase.auth.onAuthStateChange((_ev, s) => boot(s));

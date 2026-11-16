import {
  normalizeUrl,
  type AppData,
  type Category,
  type Group,
  type Website,
} from "./model";
import { DEFAULT_TOGGLE_SHORTCUT } from "./shortcut";

/** Starter links are editable examples. All icons are local; no favicon service is contacted. */
export function createInitialData(): AppData {
  const now = new Date().toISOString();
  const categories: Category[] = [
    {
      id: "category-work",
      name: "工作台",
      icon: "briefcase",
      color: "#16836B",
      createdAt: now,
    },
    {
      id: "category-ai",
      name: "AI 工具",
      icon: "sparkles",
      color: "#8763C7",
      createdAt: now,
    },
    {
      id: "category-design",
      name: "设计灵感",
      icon: "palette",
      color: "#D78351",
      createdAt: now,
    },
    {
      id: "category-dev",
      name: "开发技术",
      icon: "code",
      color: "#4B80C5",
      createdAt: now,
    },
    {
      id: "category-read",
      name: "阅读学习",
      icon: "book-open",
      color: "#BD9050",
      createdAt: now,
    },
    {
      id: "category-life",
      name: "生活服务",
      icon: "coffee",
      color: "#CC7590",
      createdAt: now,
    },
  ];
  const definitions: [string, string, string][] = [
    ["group-work-frequent", "category-work", "常用网站"],
    ["group-work-team", "category-work", "协作办公"],
    ["group-work-tools", "category-work", "效率工具"],
    ["group-work-docs", "category-work", "云端文档"],
    ["group-ai-chat", "category-ai", "对话助手"],
    ["group-ai-creation", "category-ai", "创作工具"],
    ["group-ai-dev", "category-ai", "开发资源"],
    ["group-design-inspiration", "category-design", "灵感采集"],
    ["group-design-assets", "category-design", "设计资源"],
    ["group-dev-docs", "category-dev", "技术文档"],
    ["group-dev-community", "category-dev", "技术社区"],
    ["group-dev-cloud", "category-dev", "云与部署"],
    ["group-read-daily", "category-read", "每日阅读"],
    ["group-read-study", "category-read", "在线学习"],
    ["group-life-daily", "category-life", "日常服务"],
    ["group-life-media", "category-life", "影音休闲"],
  ];
  const groups: Group[] = definitions.map(([id, categoryId, name]) => ({
    id,
    categoryId,
    name,
    createdAt: now,
  }));
  const websites: Website[] = [];
  function add(
    groupId: string,
    title: string,
    url: string,
    description: string,
    icon: string,
    color: string,
    tags: string[],
    favorite = false,
  ) {
    websites.push({
      id: `website-${websites.length + 1}`,
      groupId,
      title,
      url: normalizeUrl(url),
      description,
      icon,
      color,
      tags,
      favorite,
      visitCount: 0,
      lastVisitedAt: null,
      createdAt: now,
      updatedAt: now,
    });
  }
  add(
    "group-work-frequent",
    "GitHub",
    "https://github.com",
    "代码托管、开源项目与团队协作",
    "github",
    "#24292F",
    ["开发", "代码"],
    true,
  );
  add(
    "group-work-frequent",
    "Figma",
    "https://www.figma.com",
    "从想法到界面，和团队一起设计",
    "figma",
    "#AB6AE0",
    ["设计", "协作"],
    true,
  );
  add(
    "group-work-frequent",
    "Notion",
    "https://www.notion.so",
    "把笔记、知识和项目放在一起",
    "notion",
    "#37352F",
    ["笔记", "知识库"],
    true,
  );
  add(
    "group-work-frequent",
    "飞书",
    "https://www.feishu.cn",
    "沟通、会议、文档，一处协同",
    "feishu",
    "#3370FF",
    ["办公", "协作"],
  );
  add(
    "group-work-frequent",
    "腾讯文档",
    "https://docs.qq.com",
    "在线编辑文档、表格与演示文稿",
    "tencent",
    "#3384F5",
    ["文档", "办公"],
  );
  add(
    "group-work-frequent",
    "Vercel",
    "https://vercel.com",
    "部署网站，查看项目运行情况",
    "vercel",
    "#171717",
    ["开发", "部署"],
  );
  add(
    "group-work-frequent",
    "Linear",
    "https://linear.app",
    "跟进任务、规划产品开发进度",
    "linear",
    "#6468D9",
    ["项目", "效率"],
  );
  add(
    "group-work-frequent",
    "即时设计",
    "https://js.design",
    "在线界面设计与原型协作",
    "jsdesign",
    "#E47749",
    ["设计", "原型"],
  );
  add(
    "group-work-team",
    "语雀",
    "https://www.yuque.com",
    "记录工作，也沉淀团队知识",
    "yuque",
    "#31A66A",
    ["知识库", "文档"],
  );
  add(
    "group-work-team",
    "钉钉",
    "https://www.dingtalk.com",
    "工作沟通与团队协同",
    "dingtalk",
    "#2388EF",
    ["办公"],
  );
  add(
    "group-work-team",
    "Trello",
    "https://trello.com",
    "用看板整理任务与工作进度",
    "trello",
    "#1674C7",
    ["项目", "看板"],
  );
  add(
    "group-work-tools",
    "Todoist",
    "https://todoist.com",
    "收集待办，为重要的事留出时间",
    "todoist",
    "#DB5146",
    ["待办", "效率"],
  );
  add(
    "group-work-tools",
    "Excalidraw",
    "https://excalidraw.com",
    "随手绘制流程、草图和想法",
    "excalidraw",
    "#7765C8",
    ["白板", "绘图"],
  );
  add(
    "group-work-tools",
    "draw.io",
    "https://app.diagrams.net",
    "绘制架构、网络和流程图",
    "drawio",
    "#E88F2C",
    ["绘图", "流程图"],
  );
  add(
    "group-work-docs",
    "石墨文档",
    "https://shimo.im",
    "多人协作的在线文档与表格",
    "shimo",
    "#515D77",
    ["文档"],
  );
  add(
    "group-work-docs",
    "Google Docs",
    "https://docs.google.com",
    "在线撰写与协作编辑文档",
    "google-docs",
    "#4285F4",
    ["文档", "协作"],
  );
  add(
    "group-work-docs",
    "Microsoft 365",
    "https://www.microsoft365.com",
    "Word、Excel 和日常办公入口",
    "microsoft",
    "#D85F36",
    ["办公", "文档"],
  );
  add(
    "group-ai-chat",
    "ChatGPT",
    "https://chatgpt.com",
    "讨论想法，辅助写作与日常工作",
    "chatgpt",
    "#16836B",
    ["AI", "助手"],
    true,
  );
  add(
    "group-ai-chat",
    "Claude",
    "https://claude.ai",
    "阅读、写作与代码相关的 AI 助手",
    "claude",
    "#C57C5D",
    ["AI", "写作"],
  );
  add(
    "group-ai-chat",
    "DeepSeek",
    "https://chat.deepseek.com",
    "对话问答与推理助手",
    "deepseek",
    "#4B6BDE",
    ["AI", "推理"],
  );
  add(
    "group-ai-creation",
    "Canva",
    "https://www.canva.com",
    "海报、演示文稿与日常创意设计",
    "canva",
    "#00A5A7",
    ["设计", "创作"],
  );
  add(
    "group-ai-creation",
    "即梦 AI",
    "https://jimeng.jianying.com",
    "图片与视频创作工具",
    "jimeng",
    "#9672D8",
    ["图片", "视频"],
  );
  add(
    "group-ai-dev",
    "Hugging Face",
    "https://huggingface.co",
    "查找模型、数据集和应用示例",
    "huggingface",
    "#D6A329",
    ["模型", "开发"],
  );
  add(
    "group-design-inspiration",
    "Dribbble",
    "https://dribbble.com",
    "浏览界面、品牌与创意作品",
    "dribbble",
    "#D96E9A",
    ["灵感", "设计"],
  );
  add(
    "group-design-inspiration",
    "Behance",
    "https://www.behance.net",
    "发现设计师的完整项目作品",
    "behance",
    "#3569E3",
    ["作品", "灵感"],
  );
  add(
    "group-design-inspiration",
    "站酷",
    "https://www.zcool.com.cn",
    "设计作品与创意交流社区",
    "zcool",
    "#CFAB27",
    ["设计", "社区"],
  );
  add(
    "group-design-assets",
    "Unsplash",
    "https://unsplash.com",
    "查找摄影图片与视觉参考",
    "unsplash",
    "#313B42",
    ["摄影", "素材"],
  );
  add(
    "group-design-assets",
    "Lucide",
    "https://lucide.dev",
    "线性图标与使用文档",
    "lucide",
    "#DE7C6D",
    ["图标", "素材"],
  );
  add(
    "group-dev-docs",
    "MDN Web Docs",
    "https://developer.mozilla.org",
    "HTML、CSS 与 JavaScript 文档",
    "mdn",
    "#426CA7",
    ["前端", "文档"],
    true,
  );
  add(
    "group-dev-docs",
    "React",
    "https://react.dev",
    "React 官方指南与 API 参考",
    "react",
    "#2D93B3",
    ["前端", "文档"],
  );
  add(
    "group-dev-docs",
    "Tauri",
    "https://v2.tauri.app",
    "跨平台桌面应用开发文档",
    "tauri",
    "#B7862F",
    ["桌面", "Rust"],
  );
  add(
    "group-dev-community",
    "掘金",
    "https://juejin.cn",
    "阅读技术文章与开发经验",
    "juejin",
    "#3C7ADE",
    ["技术", "社区"],
  );
  add(
    "group-dev-community",
    "Stack Overflow",
    "https://stackoverflow.com",
    "查找编程问题与社区解答",
    "stackoverflow",
    "#DC8243",
    ["问答", "开发"],
  );
  add(
    "group-dev-cloud",
    "Cloudflare",
    "https://dash.cloudflare.com",
    "管理域名、站点和边缘服务",
    "cloudflare",
    "#DC923F",
    ["云服务", "部署"],
  );
  add(
    "group-dev-cloud",
    "阿里云",
    "https://www.aliyun.com",
    "云服务器与应用服务控制台",
    "aliyun",
    "#E38238",
    ["云服务"],
  );
  add(
    "group-read-daily",
    "少数派",
    "https://sspai.com",
    "数字生活、工具与使用方法",
    "sspai",
    "#BC635B",
    ["阅读", "效率"],
  );
  add(
    "group-read-daily",
    "豆瓣读书",
    "https://book.douban.com",
    "发现书籍，整理阅读清单",
    "douban",
    "#439059",
    ["阅读", "书籍"],
  );
  add(
    "group-read-study",
    "中国大学 MOOC",
    "https://www.icourse163.org",
    "在线课程与系统学习",
    "mooc",
    "#4A956F",
    ["学习", "课程"],
  );
  add(
    "group-read-study",
    "Coursera",
    "https://www.coursera.org",
    "浏览在线课程与专业学习内容",
    "coursera",
    "#3269CB",
    ["学习", "课程"],
  );
  add(
    "group-life-daily",
    "高德地图",
    "https://www.amap.com",
    "查路线、地点与出行信息",
    "amap",
    "#4C8BDF",
    ["出行", "地图"],
  );
  add(
    "group-life-daily",
    "12306",
    "https://www.12306.cn",
    "铁路车票与出行服务",
    "train",
    "#4B82B5",
    ["出行"],
  );
  add(
    "group-life-media",
    "哔哩哔哩",
    "https://www.bilibili.com",
    "视频、知识与兴趣内容",
    "bilibili",
    "#CB7793",
    ["视频"],
  );
  add(
    "group-life-media",
    "网易云音乐",
    "https://music.163.com",
    "听音乐，收藏喜欢的歌单",
    "music",
    "#C55E60",
    ["音乐"],
  );
  return {
    schemaVersion: 1,
    categories,
    groups,
    websites,
    settings: {
      theme: "light",
      view: "grid",
      density: "comfortable",
      confirmBeforeDelete: true,
      autoStart: false,
      silentStart: false,
      closeToTray: false,
      toggleShortcut: DEFAULT_TOGGLE_SHORTCUT,
    },
  };
}

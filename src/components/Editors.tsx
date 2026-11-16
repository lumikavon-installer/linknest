import { useEffect, useRef, useState, type FormEvent } from "react";
import { ExternalLink, Link2 } from "lucide-react";
import {
  type AppData,
  type Category,
  type Group,
  type Website,
  createId,
  normalizeUrl,
} from "../lib/model";
import { CATEGORY_ICONS, COLORS, CategoryIcon, WebsiteLogo } from "./Icons";
import { Modal } from "./Modal";
interface BaseProps {
  data: AppData;
  onClose: () => void;
}
export function WebsiteEditor({
  data,
  site,
  initialGroupId,
  onSave,
  onClose,
}: BaseProps & {
  site?: Website;
  initialGroupId?: string;
  onSave: (site: Website) => boolean | Promise<boolean>;
}) {
  const existingGroup = data.groups.find(
    (g) => g.id === (site?.groupId || initialGroupId),
  );
  const [categoryId, setCategoryId] = useState(
    existingGroup?.categoryId ||
      (initialGroupId ? data.categories[0]?.id : "") ||
      "",
  );
  const [groupId, setGroupId] = useState(existingGroup?.id || "");
  const [title, setTitle] = useState(site?.title || "");
  const [url, setUrl] = useState(site?.url || "");
  const [description, setDescription] = useState(site?.description || "");
  const [tags, setTags] = useState(site?.tags.join("，") || "");
  const [color, setColor] = useState(site?.color || COLORS[0]);
  const [favorite, setFavorite] = useState(site?.favorite || false);
  const [error, setError] = useState("");
  const [errorField, setErrorField] = useState<
    "title" | "url" | "group" | "tags" | null
  >(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const groups = data.groups.filter((g) => g.categoryId === categoryId);
  useEffect(() => {
    if (!error) return;
    const target =
      errorField === "title"
        ? "site-title"
        : errorField === "url"
          ? "site-url"
          : errorField === "group"
            ? "site-group"
            : errorField === "tags"
              ? "site-tags"
              : "";
    document.getElementById(target)?.focus({ preventScroll: true });
    if (typeof errorRef.current?.scrollIntoView === "function")
      errorRef.current.scrollIntoView({ block: "nearest" });
  }, [error, errorField]);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setErrorField(null);
    try {
      if (!title.trim()) {
        setErrorField("title");
        throw new Error("请填写网站名称。");
      }
      if (
        !groupId ||
        !data.groups.some(
          (g) => g.id === groupId && g.categoryId === categoryId,
        )
      ) {
        setErrorField("group");
        throw new Error("请先选择分类和分组，再添加网站。");
      }
      let safeUrl: string;
      try {
        safeUrl = normalizeUrl(url);
      } catch (e) {
        setErrorField("url");
        throw e;
      }
      if (
        data.websites.some(
          (s) =>
            s.id !== site?.id && s.groupId === groupId && s.url === safeUrl,
        )
      ) {
        setErrorField("url");
        throw new Error("这个分组中已存在相同网址，请检查后再添加。");
      }
      const parsedTags = Array.from(
        new Set(
          tags
            .split(/[,，]/)
            .map((t) => t.trim())
            .filter(Boolean),
        ),
      );
      if (parsedTags.length > 12 || parsedTags.some((t) => t.length > 30)) {
        setErrorField("tags");
        throw new Error("最多添加 12 个标签，每个标签不超过 30 个字符。");
      }
      const now = new Date().toISOString();
      const saved = await onSave({
        id: site?.id || createId("site"),
        groupId,
        title: title.trim(),
        url: safeUrl,
        description: description.trim(),
        tags: parsedTags,
        icon: site?.icon || title.trim().slice(0, 2),
        color,
        favorite,
        visitCount: site?.visitCount || 0,
        lastVisitedAt: site?.lastVisitedAt || null,
        createdAt: site?.createdAt || now,
        updatedAt: now,
      });
      if (saved === false)
        throw new Error("更改未能保存到本机，请重试或先导出备份。");
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败，请检查填写内容。");
    }
  };
  return (
    <Modal
      title={site ? "编辑网站" : "添加网站"}
      subtitle="给常用的网站，安排一个顺手的位置。"
      onClose={onClose}
      footer={
        <>
          <button className="secondary-button" onClick={onClose}>
            取消
          </button>
          <button className="primary-button" type="submit" form="website-form">
            {site ? "保存修改" : "添加网站"}
          </button>
        </>
      }
    >
      <form id="website-form" onSubmit={save}>
        {!site && !initialGroupId && (
          <p className="field-hint target-hint">
            你正在汇总视图或搜索结果中添加网站，请先选择要保存到的分类和分组。
          </p>
        )}
        <div className="website-preview">
          <WebsiteLogo
            icon={site?.icon || title.slice(0, 2) || "网"}
            title={title || "网站"}
            color={color}
          />
          <div>
            <strong>{title || "你的网站"}</strong>
            <span>{url || "填写网址，即可一键访问"}</span>
          </div>
          <ExternalLink size={17} />
        </div>
        <div className="form-field">
          <label className="field-label" htmlFor="site-title">
            网站名称 <span className="required">*</span>
          </label>
          <input
            data-autofocus
            id="site-title"
            className="text-input"
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如：GitHub"
            aria-invalid={errorField === "title"}
            aria-describedby={
              errorField === "title" ? "website-form-error" : undefined
            }
            required
          />
        </div>
        <div className="form-field">
          <label className="field-label" htmlFor="site-url">
            网站地址 <span className="required">*</span>
          </label>
          <div className="input-with-icon">
            <Link2 size={17} />
            <input
              id="site-url"
              className="text-input"
              maxLength={2048}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com"
              aria-invalid={errorField === "url"}
              aria-describedby={
                errorField === "url" ? "website-form-error" : undefined
              }
              required
            />
          </div>
          <p className="field-hint">支持 HTTPS / HTTP，也可以直接输入域名。</p>
        </div>
        <div className="form-row">
          <div className="form-field">
            <label className="field-label" htmlFor="site-category">
              所属分类
            </label>
            <select
              id="site-category"
              className="text-input"
              value={categoryId}
              onChange={(e) => {
                setCategoryId(e.target.value);
                setGroupId(
                  data.groups.find((g) => g.categoryId === e.target.value)
                    ?.id || "",
                );
              }}
            >
              {!categoryId && (
                <option value="">
                  {data.categories.length ? "请选择分类" : "还没有分类"}
                </option>
              )}
              {data.categories.map((c) => (
                <option value={c.id} key={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label className="field-label" htmlFor="site-group">
              所属分组
            </label>
            <select
              id="site-group"
              className="text-input"
              value={groupId}
              aria-invalid={errorField === "group"}
              aria-describedby={
                errorField === "group" ? "website-form-error" : undefined
              }
              onChange={(e) => setGroupId(e.target.value)}
            >
              {!categoryId && <option value="">请先选择分类</option>}
              {categoryId && !groups.length && (
                <option value="">此分类还没有分组</option>
              )}
              {categoryId && groups.length > 0 && !groupId && (
                <option value="">请选择分组</option>
              )}
              {groups.map((g) => (
                <option value={g.id} key={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="form-field">
          <label className="field-label" htmlFor="site-description">
            一句话描述 <span className="optional">选填</span>
          </label>
          <textarea
            id="site-description"
            className="text-area"
            value={description}
            maxLength={1000}
            rows={2}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="记录它的用途，下次更容易找到。"
          />
        </div>
        <div className="form-field">
          <label className="field-label" htmlFor="site-tags">
            标签 <span className="optional">选填</span>
          </label>
          <input
            id="site-tags"
            className="text-input"
            value={tags}
            maxLength={400}
            onChange={(e) => setTags(e.target.value)}
            aria-invalid={errorField === "tags"}
            aria-describedby={
              errorField === "tags" ? "website-form-error" : undefined
            }
            placeholder="设计，协作，灵感（用逗号分隔）"
          />
        </div>
        <div className="form-row form-row-aligned">
          <div>
            <label className="field-label">图标颜色</label>
            <ColorPicker value={color} onChange={setColor} />
          </div>
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={favorite}
              onChange={(e) => setFavorite(e.target.checked)}
            />
            加入我的收藏
          </label>
        </div>
        {error && (
          <p
            className="form-error"
            id="website-form-error"
            role="alert"
            ref={errorRef}
          >
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
function ColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="color-picker" role="group" aria-label="选择颜色">
      {COLORS.map((c) => (
        <button
          key={c}
          type="button"
          className={`color-swatch ${value === c ? "selected" : ""}`}
          style={{ backgroundColor: c }}
          aria-label={`选择颜色 ${c}`}
          aria-pressed={value === c}
          onClick={() => onChange(c)}
        />
      ))}
    </div>
  );
}
export function CategoryEditor({
  data,
  category,
  onSave,
  onClose,
}: BaseProps & {
  category?: Category;
  onSave: (category: Category) => boolean | Promise<boolean>;
}) {
  const [name, setName] = useState(category?.name || "");
  const [icon, setIcon] = useState(category?.icon || "folder");
  const [color, setColor] = useState(category?.color || COLORS[0]);
  const [error, setError] = useState("");
  const [invalidName, setInvalidName] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!error) return;
    if (invalidName)
      document.getElementById("category-name")?.focus({ preventScroll: true });
    else errorRef.current?.focus({ preventScroll: true });
    if (typeof errorRef.current?.scrollIntoView === "function")
      errorRef.current.scrollIntoView({ block: "nearest" });
  }, [error, invalidName]);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setInvalidName(false);
    if (!name.trim()) {
      setInvalidName(true);
      return setError("请填写分类名称。");
    }
    if (
      name.trim() !== category?.name &&
      data.categories.some(
        (c) =>
          c.id !== category?.id &&
          c.name.toLowerCase() === name.trim().toLowerCase(),
      )
    ) {
      setInvalidName(true);
      return setError("已有同名分类，请换一个名称。");
    }
    try {
      const saved = await onSave({
        id: category?.id || createId("category"),
        name: name.trim(),
        icon,
        color,
        createdAt: category?.createdAt || new Date().toISOString(),
      });
      if (saved === false)
        throw new Error("更改未能保存到本机，请重试或先导出备份。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败，请重试。");
    }
  };
  return (
    <Modal
      title={category ? "编辑分类" : "新建分类"}
      subtitle="分类显示在左侧导航，例如工作、学习或生活。"
      onClose={onClose}
      footer={
        <>
          <button className="secondary-button" onClick={onClose}>
            取消
          </button>
          <button className="primary-button" form="category-form" type="submit">
            {category ? "保存修改" : "创建分类"}
          </button>
        </>
      }
    >
      <form id="category-form" onSubmit={save}>
        <div className="form-field">
          <label className="field-label" htmlFor="category-name">
            分类名称 <span className="required">*</span>
          </label>
          <input
            data-autofocus
            className="text-input"
            id="category-name"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：开发技术"
            aria-invalid={invalidName}
            aria-describedby={
              invalidName && error ? "category-form-error" : undefined
            }
            required
          />
        </div>
        <div className="form-field">
          <label className="field-label">选择图标</label>
          <div className="icon-picker" role="group" aria-label="选择分类图标">
            {CATEGORY_ICONS.map((i) => (
              <button
                key={i}
                type="button"
                aria-label={`分类图标 ${i}`}
                aria-pressed={icon === i}
                className={`icon-choice ${icon === i ? "selected" : ""}`}
                onClick={() => setIcon(i)}
              >
                <CategoryIcon name={i} size={21} />
              </button>
            ))}
          </div>
        </div>
        <div className="form-field">
          <label className="field-label">主题颜色</label>
          <ColorPicker value={color} onChange={setColor} />
        </div>
        {!category && (
          <p className="field-hint">
            创建分类时，会自动添加一个「常用网站」分组。
          </p>
        )}
        {error && (
          <p
            className="form-error"
            id="category-form-error"
            role="alert"
            tabIndex={-1}
            ref={errorRef}
          >
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
export function GroupEditor({
  data,
  group,
  initialCategoryId,
  onSave,
  onClose,
}: BaseProps & {
  group?: Group;
  initialCategoryId?: string;
  onSave: (group: Group) => boolean | Promise<boolean>;
}) {
  const [name, setName] = useState(group?.name || "");
  const [categoryId, setCategoryId] = useState(
    group?.categoryId || initialCategoryId || data.categories[0]?.id || "",
  );
  const [error, setError] = useState("");
  const [invalidName, setInvalidName] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!error) return;
    if (invalidName)
      document.getElementById("group-name")?.focus({ preventScroll: true });
    else errorRef.current?.focus({ preventScroll: true });
    if (typeof errorRef.current?.scrollIntoView === "function")
      errorRef.current.scrollIntoView({ block: "nearest" });
  }, [error, invalidName]);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setInvalidName(false);
    if (!name.trim()) {
      setInvalidName(true);
      return setError("请填写分组名称。");
    }
    if (!data.categories.some((c) => c.id === categoryId))
      return setError("请先创建一个分类。");
    if (
      (name.trim() !== group?.name || categoryId !== group?.categoryId) &&
      data.groups.some(
        (g) =>
          g.id !== group?.id &&
          g.categoryId === categoryId &&
          g.name.toLowerCase() === name.trim().toLowerCase(),
      )
    ) {
      setInvalidName(true);
      return setError("此分类下已有同名分组。");
    }
    try {
      const saved = await onSave({
        id: group?.id || createId("group"),
        categoryId,
        name: name.trim(),
        createdAt: group?.createdAt || new Date().toISOString(),
      });
      if (saved === false)
        throw new Error("更改未能保存到本机，请重试或先导出备份。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败，请重试。");
    }
  };
  return (
    <Modal
      title={group ? "编辑分组" : "新建分组"}
      subtitle="分组显示在顶部标签栏，把相近的网站收在一起。"
      onClose={onClose}
      footer={
        <>
          <button className="secondary-button" onClick={onClose}>
            取消
          </button>
          <button className="primary-button" form="group-form" type="submit">
            {group ? "保存修改" : "创建分组"}
          </button>
        </>
      }
    >
      <form id="group-form" onSubmit={save}>
        <div className="form-field">
          <label className="field-label" htmlFor="group-name">
            分组名称 <span className="required">*</span>
          </label>
          <input
            data-autofocus
            id="group-name"
            className="text-input"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：协作办公"
            aria-invalid={invalidName}
            aria-describedby={
              invalidName && error ? "group-form-error" : undefined
            }
            required
          />
        </div>
        <div className="form-field">
          <label className="field-label" htmlFor="group-category">
            所属分类
          </label>
          <select
            id="group-category"
            className="text-input"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            {data.categories.map((c) => (
              <option value={c.id} key={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        {group && (
          <p className="field-hint">更改分类时，分组内的网站会一起移动。</p>
        )}
        {error && (
          <p
            className="form-error"
            id="group-form-error"
            role="alert"
            tabIndex={-1}
            ref={errorRef}
          >
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

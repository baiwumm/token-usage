"use client";

import type { SharedProps } from "fumadocs-ui/contexts/search";

import { useStaticSearch } from "fumadocs-core/search/client";
import {
  SearchDialog,
  SearchDialogClose,
  SearchDialogContent,
  SearchDialogHeader,
  SearchDialogIcon,
  SearchDialogInput,
  SearchDialogList,
  SearchDialogOverlay,
} from "fumadocs-ui/components/dialog/search";
import { useI18n } from "fumadocs-ui/contexts/i18n";

interface StaticSearchDialogProps extends SharedProps {
  api?: string;
}

// fumadocs 17 的默认搜索对话框只走 useFetchSearch（带 query 参数的动态 API），
// 而本站是静态导出：out/api/search 是构建期固化的整份索引文件，必须在浏览器
// 里拉取后用 useStaticSearch 本地检索（v16 的 type:"static" 选项已移除）。
export default function StaticSearchDialog({
  api = "/api/search",
  ...props
}: StaticSearchDialogProps) {
  const { locale } = useI18n();
  const search = useStaticSearch({ from: api, locale });

  return (
    <SearchDialog {...search} {...props}>
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput />
          <SearchDialogClose />
        </SearchDialogHeader>
        <SearchDialogList />
      </SearchDialogContent>
    </SearchDialog>
  );
}

import { useState } from "react";
import { useTranslation } from "react-i18next";

interface IProps {
    keyword: string;
    onKeywordChange: (keyword: string) => void;
    onSearch: (keyword: string) => void;
    searching: boolean;
}

export default function SearchBar(props: IProps) {
    const { t } = useTranslation();
    const [draft, setDraft] = useState(props.keyword);

    const submit = () => {
        const query = draft.trim();
        if (!query) {
            return;
        }
        props.onSearch(query);
    };

    return (
        <div className="web-search">
            <input
                className="web-search-input"
                type="search"
                value={draft}
                placeholder={t("app_header.search_placeholder")}
                onChange={(e) => {
                    setDraft(e.target.value);
                    props.onKeywordChange(e.target.value);
                }}
                onKeyDown={(e) => {
                    if (e.key === "Enter") {
                        submit();
                    }
                }}
            ></input>
            <button
                className="web-search-button"
                disabled={props.searching}
                onClick={submit}
            >
                {props.searching ? t("common.loading") : t("web.search")}
            </button>
        </div>
    );
}

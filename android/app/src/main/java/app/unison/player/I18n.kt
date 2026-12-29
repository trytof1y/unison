package app.unison.player

object I18n {
    @Volatile
    private var currentLang: String = "ru"

    fun setLanguage(lang: String?) {
        currentLang = if (lang?.trim()?.lowercase() == "en") "en" else "ru"
    }

    fun getLanguage(): String = currentLang
    fun isEn(): Boolean = currentLang == "en"
    fun tr(ru: String, en: String): String = if (currentLang == "en") en else ru
}

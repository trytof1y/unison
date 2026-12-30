plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.unison.player"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.unison.player"
        minSdk = 26
        targetSdk = 35
        versionCode = 202
        versionName = "0.2.2"
    }

    buildFeatures {
        buildConfig = true
    }

    flavorDimensions += "formFactor"
    productFlavors {
        create("phone") {
            dimension = "formFactor"
            applicationId = "app.unison.player"
            buildConfigField("boolean", "IS_TV", "false")
            resValue("string", "app_name", "Unison")
        }
        create("tv") {
            dimension = "formFactor"
            applicationId = "app.unison.tv"
            buildConfigField("boolean", "IS_TV", "true")
            resValue("string", "app_name", "Unison TV")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // Sign with debug key so APK installs directly out of the box without requiring external keystore secrets
            signingConfig = signingConfigs.getByName("debug")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            applicationIdSuffix = ""
            isDebuggable = true
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        resources {
            excludes += setOf(
                "META-INF/DEPENDENCIES",
                "META-INF/LICENSE",
                "META-INF/LICENSE.txt",
                "META-INF/NOTICE",
                "META-INF/NOTICE.txt",
                "META-INF/*.kotlin_module"
            )
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // Media3 / ExoPlayer + HLS + MediaSession
    implementation("androidx.media3:media3-exoplayer:1.5.1")
    implementation("androidx.media3:media3-exoplayer-hls:1.5.1")
    implementation("androidx.media3:media3-exoplayer-dash:1.5.1")
    implementation("androidx.media3:media3-session:1.5.1")
    implementation("androidx.media3:media3-common:1.5.1")

    // Networking, JSON, Embedded loopback HTTP server
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.google.code.gson:gson:2.11.0")
    implementation("org.nanohttpd:nanohttpd:2.3.1")

    // Pure-Java YouTube & SoundCloud extractor (zero Python required)
    implementation("com.github.TeamNewPipe:NewPipeExtractor:v0.26.5")
}

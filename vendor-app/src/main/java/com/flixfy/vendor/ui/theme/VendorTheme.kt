package com.flixfy.vendor.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.flixfy.vendor.R

object FixflyBrand {
  val Navy = Color(0xFF10243E)
  val NavyDeep = Color(0xFF0A192F)
  val Blue = Color(0xFF0879D1)
  val Sky = Color(0xFF36BDF5)
  val SkyLight = Color(0xFFE6F3FD)
  val CanvasBg = Color(0xFFF4F7FB)
  val CardWhite = Color(0xFFFFFFFF)
  val SlateText = Color(0xFF475569)
  val SlateMuted = Color(0xFF64748B)
  val BorderSubtle = Color(0xFFE2E8F0)

  val Emerald = Color(0xFF059669)
  val EmeraldBg = Color(0xFFECFDF5)
  val EmeraldBorder = Color(0xFFA7F3D0)

  val Amber = Color(0xFFD97706)
  val AmberBg = Color(0xFFFFFBEB)
  val AmberBorder = Color(0xFFFDE68A)

  val Rose = Color(0xFFE11D48)
  val RoseBg = Color(0xFFFFF1F2)
  val RoseBorder = Color(0xFFFECDD3)

  val BlueBg = Color(0xFFEFF6FF)
  val BlueBorder = Color(0xFFBFDBFE)
}

val OutfitFontFamily = FontFamily(
  Font(R.font.outfit, FontWeight.Normal),
  Font(R.font.outfit, FontWeight.SemiBold),
  Font(R.font.outfit, FontWeight.Bold),
  Font(R.font.outfit, FontWeight.ExtraBold)
)

val JakartaFontFamily = FontFamily(
  Font(R.font.plus_jakarta_sans, FontWeight.Normal),
  Font(R.font.plus_jakarta_sans, FontWeight.Medium),
  Font(R.font.plus_jakarta_sans, FontWeight.SemiBold),
  Font(R.font.plus_jakarta_sans, FontWeight.Bold)
)

private val FixflyColorScheme = lightColorScheme(
  primary = FixflyBrand.Blue,
  onPrimary = Color.White,
  primaryContainer = FixflyBrand.SkyLight,
  onPrimaryContainer = FixflyBrand.Navy,
  secondary = FixflyBrand.Navy,
  onSecondary = Color.White,
  secondaryContainer = Color(0xFFE2EBF5),
  onSecondaryContainer = FixflyBrand.Navy,
  tertiary = FixflyBrand.Emerald,
  onTertiary = Color.White,
  background = FixflyBrand.CanvasBg,
  onBackground = FixflyBrand.Navy,
  surface = FixflyBrand.CardWhite,
  onSurface = FixflyBrand.Navy,
  surfaceVariant = Color(0xFFF1F5F9),
  onSurfaceVariant = FixflyBrand.SlateText,
  outline = FixflyBrand.BorderSubtle,
  error = FixflyBrand.Rose,
  onError = Color.White
)

private val FixflyTypography = Typography(
  displaySmall = TextStyle(
    fontFamily = OutfitFontFamily,
    fontWeight = FontWeight.ExtraBold,
    fontSize = 32.sp,
    lineHeight = 38.sp,
    letterSpacing = (-0.5).sp
  ),
  headlineMedium = TextStyle(
    fontFamily = OutfitFontFamily,
    fontWeight = FontWeight.ExtraBold,
    fontSize = 24.sp,
    lineHeight = 30.sp,
    letterSpacing = (-0.3).sp
  ),
  headlineSmall = TextStyle(
    fontFamily = OutfitFontFamily,
    fontWeight = FontWeight.Bold,
    fontSize = 20.sp,
    lineHeight = 26.sp
  ),
  titleLarge = TextStyle(
    fontFamily = OutfitFontFamily,
    fontWeight = FontWeight.Bold,
    fontSize = 18.sp,
    lineHeight = 24.sp
  ),
  titleMedium = TextStyle(
    fontFamily = JakartaFontFamily,
    fontWeight = FontWeight.Bold,
    fontSize = 15.sp,
    lineHeight = 20.sp
  ),
  bodyLarge = TextStyle(
    fontFamily = JakartaFontFamily,
    fontWeight = FontWeight.Normal,
    fontSize = 15.sp,
    lineHeight = 22.sp
  ),
  bodyMedium = TextStyle(
    fontFamily = JakartaFontFamily,
    fontWeight = FontWeight.Normal,
    fontSize = 13.5.sp,
    lineHeight = 20.sp
  ),
  bodySmall = TextStyle(
    fontFamily = JakartaFontFamily,
    fontWeight = FontWeight.Normal,
    fontSize = 12.sp,
    lineHeight = 16.sp
  ),
  labelLarge = TextStyle(
    fontFamily = JakartaFontFamily,
    fontWeight = FontWeight.Bold,
    fontSize = 14.sp,
    lineHeight = 20.sp
  ),
  labelMedium = TextStyle(
    fontFamily = JakartaFontFamily,
    fontWeight = FontWeight.SemiBold,
    fontSize = 12.sp,
    lineHeight = 16.sp
  ),
  labelSmall = TextStyle(
    fontFamily = JakartaFontFamily,
    fontWeight = FontWeight.Bold,
    fontSize = 10.5.sp,
    lineHeight = 14.sp,
    letterSpacing = 0.4.sp
  )
)

@Composable
fun FixflyVendorTheme(content: @Composable () -> Unit) {
  MaterialTheme(
    colorScheme = FixflyColorScheme,
    typography = FixflyTypography,
    content = content
  )
}

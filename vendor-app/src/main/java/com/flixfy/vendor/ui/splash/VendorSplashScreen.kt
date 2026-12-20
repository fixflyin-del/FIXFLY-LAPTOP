package com.flixfy.vendor.ui.splash

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Bolt
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.flixfy.vendor.R
import com.flixfy.vendor.ui.theme.FixflyBrand
import com.flixfy.vendor.ui.theme.OutfitFontFamily
import kotlinx.coroutines.delay

@Composable
fun VendorSplashScreen(
  isDirectLink: Boolean = false,
  onFinished: () -> Unit
) {
  var showCard1 by remember { mutableStateOf(false) }
  var showCard2 by remember { mutableStateOf(false) }
  var showCard3 by remember { mutableStateOf(false) }
  val logoScale = remember { Animatable(0.84f) }
  val logoAlpha = remember { Animatable(0f) }
  val progress = remember { Animatable(0f) }

  val infinite = rememberInfiniteTransition(label = "splash_ambient")
  val haloPulse by infinite.animateFloat(
    initialValue = 0.92f,
    targetValue = 1.10f,
    animationSpec = infiniteRepeatable(
      animation = tween(1600, easing = FastOutSlowInEasing),
      repeatMode = RepeatMode.Reverse
    ),
    label = "halo_scale"
  )
  val logoFloatY by infinite.animateFloat(
    initialValue = 0f,
    targetValue = -6f,
    animationSpec = infiniteRepeatable(
      animation = tween(1800, easing = FastOutSlowInEasing),
      repeatMode = RepeatMode.Reverse
    ),
    label = "logo_float"
  )
  val shimmerShift by infinite.animateFloat(
    initialValue = 0f,
    targetValue = 1f,
    animationSpec = infiniteRepeatable(
      animation = tween(1800, easing = FastOutSlowInEasing),
      repeatMode = RepeatMode.Restart
    ),
    label = "top_bar_shimmer"
  )

  LaunchedEffect(Unit) {
    logoAlpha.animateTo(1f, tween(420))
  }
  LaunchedEffect(Unit) {
    logoScale.animateTo(1f, tween(540, easing = FastOutSlowInEasing))
  }
  LaunchedEffect(Unit) {
    delay(220)
    showCard1 = true
    delay(150)
    showCard2 = true
    delay(150)
    showCard3 = true
  }
  LaunchedEffect(Unit) {
    progress.animateTo(1f, tween(2250, easing = FastOutSlowInEasing))
    delay(180)
    onFinished()
  }

  Box(
    modifier = Modifier
      .fillMaxSize()
      .background(
        Brush.verticalGradient(
          colors = listOf(Color(0xFFFFFFFF), Color(0xFFF3F8FF), Color(0xFFE8F3FF))
        )
      )
      .clickable(
        interactionSource = remember { MutableInteractionSource() },
        indication = null,
        onClick = onFinished
      )
      .testTag("vendor_splash_screen")
  ) {
    // Soft corner radial glows matching User app splash atmosphere
    Canvas(modifier = Modifier.fillMaxSize()) {
      drawCircle(
        brush = Brush.radialGradient(
          colors = listOf(FixflyBrand.Sky.copy(alpha = 0.22f), Color.Transparent),
          center = Offset(size.width * 0.18f, size.height * 0.14f),
          radius = size.minDimension * 0.65f
        ),
        center = Offset(size.width * 0.18f, size.height * 0.14f),
        radius = size.minDimension * 0.65f
      )
      drawCircle(
        brush = Brush.radialGradient(
          colors = listOf(FixflyBrand.Blue.copy(alpha = 0.18f), Color.Transparent),
          center = Offset(size.width * 0.86f, size.height * 0.84f),
          radius = size.minDimension * 0.68f
        ),
        center = Offset(size.width * 0.86f, size.height * 0.84f),
        radius = size.minDimension * 0.68f
      )
    }

    // Animated top shimmer accent bar
    Canvas(
      modifier = Modifier
        .fillMaxWidth()
        .height(4.dp)
        .align(Alignment.TopCenter)
    ) {
      val startX = -size.width + (shimmerShift * size.width * 2f)
      drawRect(
        brush = Brush.horizontalGradient(
          colors = listOf(FixflyBrand.Blue, FixflyBrand.Sky, FixflyBrand.Navy, FixflyBrand.Blue),
          startX = startX,
          endX = startX + size.width
        )
      )
    }

    Column(
      modifier = Modifier
        .fillMaxSize()
        .windowInsetsPadding(WindowInsets.safeDrawing)
        .padding(horizontal = 24.dp, vertical = 20.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.Center
    ) {
      Column(
        modifier = Modifier
          .fillMaxWidth()
          .widthIn(max = 440.dp),
        horizontalAlignment = Alignment.CenterHorizontally
      ) {
        // Logo with pulsing sky radial halo + gentle float
        Box(
          contentAlignment = Alignment.Center,
          modifier = Modifier
            .width(240.dp)
            .height(116.dp)
            .alpha(logoAlpha.value)
            .scale(logoScale.value)
        ) {
          Box(
            modifier = Modifier
              .width(220.dp)
              .height(98.dp)
              .scale(haloPulse)
              .clip(RoundedCornerShape(999.dp))
              .background(
                Brush.radialGradient(
                  colors = listOf(
                    FixflyBrand.Sky.copy(alpha = 0.34f),
                    FixflyBrand.Blue.copy(alpha = 0.10f),
                    Color.Transparent
                  )
                )
              )
          )
          Image(
            painter = painterResource(id = R.drawable.fixfly_logo_transparent),
            contentDescription = stringResource(id = R.string.app_name),
            contentScale = ContentScale.Fit,
            modifier = Modifier
              .width(210.dp)
              .height(86.dp)
              .padding(top = (logoFloatY + 6f).dp.coerceAtLeast(0.dp))
          )
        }

        Spacer(modifier = Modifier.height(6.dp))

        Surface(
          shape = RoundedCornerShape(999.dp),
          color = FixflyBrand.Blue.copy(alpha = 0.10f),
          border = BorderStroke(1.dp, FixflyBrand.Blue.copy(alpha = 0.22f))
        ) {
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(7.dp),
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp)
          ) {
            Box(
              modifier = Modifier
                .size(7.dp)
                .clip(CircleShape)
                .background(FixflyBrand.Blue)
            )
            Text(
              text = stringResource(id = R.string.splash_company_pill),
              style = MaterialTheme.typography.labelSmall,
              color = FixflyBrand.Blue
            )
          }
        }

        Spacer(modifier = Modifier.height(12.dp))

        Text(
          text = stringResource(id = R.string.splash_headline),
          style = MaterialTheme.typography.headlineMedium,
          color = FixflyBrand.Navy,
          textAlign = TextAlign.Center
        )

        Spacer(modifier = Modifier.height(6.dp))

        Text(
          text = stringResource(id = R.string.splash_subtitle),
          style = MaterialTheme.typography.bodyMedium,
          color = FixflyBrand.SlateText,
          textAlign = TextAlign.Center
        )

        Spacer(modifier = Modifier.height(22.dp))

        // 3 Staggered Fixfly Trust Credential Cards
        Column(
          verticalArrangement = Arrangement.spacedBy(10.dp),
          modifier = Modifier.fillMaxWidth()
        ) {
          AnimatedVisibility(
            visible = showCard1,
            enter = fadeIn(tween(340)) + slideInVertically(tween(340)) { it / 2 }
          ) {
            SplashCredentialCard(
              title = stringResource(id = R.string.splash_iso_title),
              subtitle = stringResource(id = R.string.splash_iso_subtitle),
              leading = { IsoSealBadge() }
            )
          }

          AnimatedVisibility(
            visible = showCard2,
            enter = fadeIn(tween(340)) + slideInVertically(tween(340)) { it / 2 }
          ) {
            SplashCredentialCard(
              title = stringResource(id = R.string.splash_reviews_title),
              subtitle = stringResource(id = R.string.splash_reviews_subtitle),
              subtitleColor = Color(0xFFD97706),
              leading = { GoogleGLogoBadge() }
            )
          }

          AnimatedVisibility(
            visible = showCard3,
            enter = fadeIn(tween(340)) + slideInVertically(tween(340)) { it / 2 }
          ) {
            SplashCredentialCard(
              title = stringResource(id = R.string.splash_sameday_title),
              subtitle = stringResource(id = R.string.splash_sameday_subtitle),
              leading = { SameDayBoltBadge() }
            )
          }
        }

        Spacer(modifier = Modifier.height(26.dp))

        // Smooth Fixfly progress bar
        Box(
          modifier = Modifier
            .width(190.dp)
            .height(5.dp)
            .clip(RoundedCornerShape(999.dp))
            .background(FixflyBrand.Blue.copy(alpha = 0.14f))
        ) {
          Box(
            modifier = Modifier
              .fillMaxWidth(progress.value)
              .height(5.dp)
              .clip(RoundedCornerShape(999.dp))
              .background(
                Brush.horizontalGradient(listOf(FixflyBrand.Navy, FixflyBrand.Blue, FixflyBrand.Sky))
              )
          )
        }

        Spacer(modifier = Modifier.height(10.dp))

        Text(
          text = if (isDirectLink) "Opening your assigned booking..." else "Preparing Fixfly Vendor portal...",
          style = MaterialTheme.typography.labelSmall,
          color = FixflyBrand.SlateMuted
        )
      }
    }
  }
}

@Composable
private fun SplashCredentialCard(
  title: String,
  subtitle: String,
  subtitleColor: Color = FixflyBrand.SlateMuted,
  leading: @Composable () -> Unit
) {
  Surface(
    shape = RoundedCornerShape(18.dp),
    color = Color.White.copy(alpha = 0.94f),
    border = BorderStroke(1.dp, FixflyBrand.Blue.copy(alpha = 0.14f)),
    shadowElevation = 2.dp,
    modifier = Modifier.fillMaxWidth()
  ) {
    Row(
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(12.dp),
      modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp)
    ) {
      leading()
      Column(modifier = Modifier.weight(1f)) {
        Text(
          text = title,
          style = MaterialTheme.typography.titleMedium,
          color = FixflyBrand.Navy
        )
        Text(
          text = subtitle,
          style = MaterialTheme.typography.bodySmall,
          fontWeight = FontWeight.SemiBold,
          color = subtitleColor
        )
      }
    }
  }
}

@Composable
private fun IsoSealBadge() {
  Box(
    modifier = Modifier.size(44.dp),
    contentAlignment = Alignment.Center
  ) {
    Canvas(modifier = Modifier.size(44.dp)) {
      val radius = size.minDimension / 2f
      drawCircle(
        brush = Brush.linearGradient(listOf(FixflyBrand.Navy, FixflyBrand.Blue)),
        radius = radius - 2f
      )
      drawCircle(
        color = Color.White.copy(alpha = 0.45f),
        radius = radius - 6f,
        style = Stroke(width = 1.6f)
      )
    }
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
      Text(
        text = "ISO",
        fontFamily = OutfitFontFamily,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 11.sp,
        color = Color.White,
        lineHeight = 11.sp
      )
      Text(
        text = "9001",
        fontFamily = OutfitFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 8.sp,
        color = Color(0xFFBAE6FD),
        lineHeight = 8.sp
      )
    }
    Box(
      modifier = Modifier
        .align(Alignment.BottomEnd)
        .size(16.dp)
        .clip(CircleShape)
        .background(FixflyBrand.Emerald),
      contentAlignment = Alignment.Center
    ) {
      androidx.compose.material3.Icon(
        imageVector = Icons.Rounded.Check,
        contentDescription = "Certified",
        tint = Color.White,
        modifier = Modifier.size(11.dp)
      )
    }
  }
}

@Composable
private fun GoogleGLogoBadge() {
  Surface(
    shape = CircleShape,
    color = Color.White,
    border = BorderStroke(1.dp, FixflyBrand.BorderSubtle),
    modifier = Modifier.size(44.dp)
  ) {
    Box(contentAlignment = Alignment.Center) {
      Canvas(modifier = Modifier.size(24.dp)) {
        val strokeWidth = size.minDimension * 0.21f
        val inset = strokeWidth / 2f
        val arcSize = Size(size.width - strokeWidth, size.height - strokeWidth)
        val topLeft = Offset(inset, inset)
        // Red top-left arc
        drawArc(
          color = Color(0xFFEA4335),
          startAngle = 205f,
          sweepAngle = 115f,
          useCenter = false,
          topLeft = topLeft,
          size = arcSize,
          style = Stroke(width = strokeWidth, cap = StrokeCap.Butt)
        )
        // Yellow left arc
        drawArc(
          color = Color(0xFFFBBC05),
          startAngle = 145f,
          sweepAngle = 62f,
          useCenter = false,
          topLeft = topLeft,
          size = arcSize,
          style = Stroke(width = strokeWidth, cap = StrokeCap.Butt)
        )
        // Green bottom arc
        drawArc(
          color = Color(0xFF34A853),
          startAngle = 45f,
          sweepAngle = 102f,
          useCenter = false,
          topLeft = topLeft,
          size = arcSize,
          style = Stroke(width = strokeWidth, cap = StrokeCap.Butt)
        )
        // Blue right arc
        drawArc(
          color = Color(0xFF4285F4),
          startAngle = -5f,
          sweepAngle = 52f,
          useCenter = false,
          topLeft = topLeft,
          size = arcSize,
          style = Stroke(width = strokeWidth, cap = StrokeCap.Butt)
        )
        // Blue horizontal bar of the G
        drawLine(
          color = Color(0xFF4285F4),
          start = Offset(size.width * 0.52f, size.height * 0.50f),
          end = Offset(size.width * 0.94f, size.height * 0.50f),
          strokeWidth = strokeWidth,
          cap = StrokeCap.Butt
        )
      }
    }
  }
}

@Composable
private fun SameDayBoltBadge() {
  Box(
    modifier = Modifier
      .size(44.dp)
      .clip(CircleShape)
      .background(FixflyBrand.EmeraldBg),
    contentAlignment = Alignment.Center
  ) {
    androidx.compose.material3.Icon(
      imageVector = Icons.Rounded.Bolt,
      contentDescription = "Same day service",
      tint = FixflyBrand.Emerald,
      modifier = Modifier.size(24.dp)
    )
  }
}

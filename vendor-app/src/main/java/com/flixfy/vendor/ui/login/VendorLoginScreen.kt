package com.flixfy.vendor.ui.login

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.PhoneAndroid
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.flixfy.vendor.R
import com.flixfy.vendor.ui.theme.FixflyBrand

@Composable
fun VendorLoginScreen(
  initialLoginId: String,
  isSubmitting: Boolean,
  errorMessage: String?,
  onLogin: (String, String) -> Unit
) {
  var loginId by rememberSaveable(initialLoginId) { mutableStateOf(initialLoginId) }
  var password by rememberSaveable { mutableStateOf("") }
  var showPassword by rememberSaveable { mutableStateOf(false) }
  val focusManager = LocalFocusManager.current

  Box(
    modifier = Modifier
      .fillMaxSize()
      .background(
        Brush.verticalGradient(
          colors = listOf(FixflyBrand.Navy, Color(0xFF0E2F54), FixflyBrand.CanvasBg),
          startY = 0f,
          endY = 920f
        )
      )
      .windowInsetsPadding(WindowInsets.safeDrawing)
  ) {
    Column(
      modifier = Modifier
        .fillMaxSize()
        .verticalScroll(rememberScrollState())
        .padding(horizontal = 20.dp, vertical = 28.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.Center
    ) {
      Surface(
        shape = RoundedCornerShape(22.dp),
        color = Color.White,
        shadowElevation = 6.dp
      ) {
        Image(
          painter = painterResource(id = R.drawable.fixfly_logo_transparent),
          contentDescription = stringResource(id = R.string.app_name),
          contentScale = ContentScale.Fit,
          modifier = Modifier
            .padding(horizontal = 22.dp, vertical = 14.dp)
            .width(136.dp)
            .height(50.dp)
        )
      }

      Spacer(modifier = Modifier.height(16.dp))

      Text(
        text = stringResource(id = R.string.app_name),
        style = MaterialTheme.typography.headlineMedium,
        color = Color.White
      )
      Spacer(modifier = Modifier.height(4.dp))
      Text(
        text = "Service Engineer Portal",
        style = MaterialTheme.typography.bodyMedium,
        color = Color(0xFFBAE6FD)
      )

      Spacer(modifier = Modifier.height(24.dp))

      Surface(
        shape = RoundedCornerShape(28.dp),
        color = Color.White,
        shadowElevation = 8.dp,
        border = BorderStroke(1.dp, FixflyBrand.BorderSubtle),
        modifier = Modifier
          .fillMaxWidth()
          .widthIn(max = 460.dp)
      ) {
        Column(
          modifier = Modifier.padding(24.dp),
          verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
          Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
              text = stringResource(id = R.string.login_title),
              style = MaterialTheme.typography.titleLarge,
              color = FixflyBrand.Navy
            )
            Text(
              text = stringResource(id = R.string.login_subtitle),
              style = MaterialTheme.typography.bodyMedium,
              color = FixflyBrand.SlateText
            )
          }

          if (!errorMessage.isNullOrBlank()) {
            Surface(
              shape = RoundedCornerShape(14.dp),
              color = FixflyBrand.RoseBg,
              border = BorderStroke(1.dp, FixflyBrand.RoseBorder),
              modifier = Modifier.fillMaxWidth()
            ) {
              Text(
                text = errorMessage,
                style = MaterialTheme.typography.bodySmall,
                color = FixflyBrand.Rose,
                modifier = Modifier.padding(12.dp)
              )
            }
          }

          OutlinedTextField(
            value = loginId,
            onValueChange = { loginId = it },
            label = { Text(stringResource(id = R.string.login_id_label)) },
            placeholder = { Text("e.g. 9876543210") },
            leadingIcon = {
              Icon(
                imageVector = Icons.Rounded.PhoneAndroid,
                contentDescription = null,
                tint = FixflyBrand.Blue
              )
            },
            singleLine = true,
            keyboardOptions = KeyboardOptions(
              keyboardType = KeyboardType.Phone,
              imeAction = ImeAction.Next
            ),
            shape = RoundedCornerShape(16.dp),
            colors = OutlinedTextFieldDefaults.colors(
              focusedBorderColor = FixflyBrand.Blue,
              unfocusedBorderColor = FixflyBrand.BorderSubtle
            ),
            modifier = Modifier
              .fillMaxWidth()
              .testTag("vendor_login_id_input")
          )

          OutlinedTextField(
            value = password,
            onValueChange = { password = it },
            label = { Text(stringResource(id = R.string.login_password_label)) },
            leadingIcon = {
              Icon(
                imageVector = Icons.Rounded.Lock,
                contentDescription = null,
                tint = FixflyBrand.Blue
              )
            },
            trailingIcon = {
              IconButton(
                onClick = { showPassword = !showPassword },
                modifier = Modifier.testTag("vendor_toggle_password")
              ) {
                Icon(
                  imageVector = if (showPassword) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility,
                  contentDescription = if (showPassword) "Hide password" else "Show password",
                  tint = FixflyBrand.SlateMuted
                )
              }
            },
            singleLine = true,
            visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(
              keyboardType = KeyboardType.Password,
              imeAction = ImeAction.Done
            ),
            keyboardActions = KeyboardActions(
              onDone = {
                focusManager.clearFocus()
                onLogin(loginId, password)
              }
            ),
            shape = RoundedCornerShape(16.dp),
            colors = OutlinedTextFieldDefaults.colors(
              focusedBorderColor = FixflyBrand.Blue,
              unfocusedBorderColor = FixflyBrand.BorderSubtle
            ),
            modifier = Modifier
              .fillMaxWidth()
              .testTag("vendor_password_input")
          )

          Button(
            onClick = {
              focusManager.clearFocus()
              onLogin(loginId, password)
            },
            enabled = !isSubmitting,
            shape = RoundedCornerShape(16.dp),
            colors = ButtonDefaults.buttonColors(
              containerColor = FixflyBrand.Blue,
              contentColor = Color.White
            ),
            modifier = Modifier
              .fillMaxWidth()
              .height(54.dp)
              .testTag("vendor_login_submit")
          ) {
            if (isSubmitting) {
              CircularProgressIndicator(
                color = Color.White,
                strokeWidth = 2.5.dp,
                modifier = Modifier.size(22.dp)
              )
            } else {
              Text(
                text = stringResource(id = R.string.login_button),
                style = MaterialTheme.typography.labelLarge
              )
            }
          }

          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center,
            modifier = Modifier.fillMaxWidth()
          ) {
            Icon(
              imageVector = Icons.Rounded.Shield,
              contentDescription = null,
              tint = FixflyBrand.SlateMuted,
              modifier = Modifier.size(16.dp)
            )
            Spacer(modifier = Modifier.width(6.dp))
            Text(
              text = stringResource(id = R.string.login_admin_notice),
              style = MaterialTheme.typography.bodySmall,
              color = FixflyBrand.SlateMuted,
              textAlign = TextAlign.Center
            )
          }
        }
      }
    }
  }
}
